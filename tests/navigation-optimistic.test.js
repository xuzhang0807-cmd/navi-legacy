import test from "node:test";
import assert from "node:assert/strict";
import {
  beginFavoriteOp,
  beginGroupOrderOp,
  beginSiteOrderOp,
  commitOptimisticOp,
  createOptimisticLedger,
  ensureLedgerIdentity,
  failOptimisticOp,
  readEffectiveFavorite,
  readEffectiveGroupOrder,
  rebaseOptimisticLedger,
} from "../src/features/navigation/optimistic.ts";

const makeSite = (id, groupId, order) => ({
  id,
  groupId,
  name: `Site-${id}`,
  url: `https://site-${id}.example/`,
  icon: null,
  description: "",
  isPublic: true,
  order,
});

function sampleData() {
  return {
    visibility: "private",
    favorites: [11, 12, 21],
    groups: [
      { id: 1, name: "常用", isPublic: true, order: 1, sites: [makeSite(11, 1, 1), makeSite(12, 1, 2), makeSite(13, 1, 3)] },
      { id: 2, name: "工具", isPublic: true, order: 2, sites: [makeSite(21, 2, 1), makeSite(22, 2, 2)] },
      { id: 3, name: "私密", isPublic: false, order: 3, sites: [makeSite(31, 3, 1)] },
    ],
  };
}

const groupOrder = (data) => [...data.groups].sort((a, b) => a.order - b.order).map((g) => g.id);
const siteOrder = (data, groupId) => [...data.groups.find((g) => g.id === groupId).sites].sort((a, b) => a.order - b.order).map((s) => s.id);

test("failed favorite toggle rolls back only that site without clobbering another succeeded favorite", () => {
  let data = sampleData();
  let ledger = createOptimisticLedger("admin:blog:alice");

  // 1) 收藏 13（最终失败）
  const fav13 = beginFavoriteOp(ledger, data, 13, true);
  ledger = fav13.ledger;
  data = fav13.patch(data);
  assert.deepEqual(data.favorites, [11, 12, 21, 13]);

  // 2) 期间收藏 22（最终成功）
  const fav22 = beginFavoriteOp(ledger, data, 22, true);
  ledger = fav22.ledger;
  data = fav22.patch(data);
  assert.deepEqual(data.favorites, [11, 12, 21, 13, 22]);

  ledger = commitOptimisticOp(ledger, fav22.op);

  // 3) 13 写入失败：回滚 13，保留已成功的 22
  const failed = failOptimisticOp(ledger, fav13.op);
  ledger = failed.ledger;
  assert.ok(failed.rollback);
  data = failed.rollback(data);
  assert.deepEqual(data.favorites, [11, 12, 21, 22]);
});

test("failed unfavorite restores site at original position while preserving concurrent changes", () => {
  let data = sampleData();
  let ledger = createOptimisticLedger("admin:blog:alice");

  // 取消收藏 12（原索引 1），期间新增收藏 22 成功
  const unfav12 = beginFavoriteOp(ledger, data, 12, false);
  ledger = unfav12.ledger;
  data = unfav12.patch(data);
  assert.deepEqual(data.favorites, [11, 21]);

  const fav22 = beginFavoriteOp(ledger, data, 22, true);
  ledger = fav22.ledger;
  data = fav22.patch(data);
  ledger = commitOptimisticOp(ledger, fav22.op);
  assert.deepEqual(data.favorites, [11, 21, 22]);

  // 取消收藏 12 失败：12 回到原位，22 不丢失
  const failed = failOptimisticOp(ledger, unfav12.op);
  ledger = failed.ledger;
  data = failed.rollback(data);
  assert.deepEqual(data.favorites, [11, 12, 21, 22]);
});

test("overlapping site reorders in the same group roll back to confirmed base without losing other groups", () => {
  let data = sampleData();
  let ledger = createOptimisticLedger("admin:blog:alice");

  // 同组连续两次拖拽：op1: [12, 11, 13], op2: [12, 13, 11]
  const op1 = beginSiteOrderOp(ledger, data, 1, [12, 11, 13]);
  ledger = op1.ledger;
  data = op1.patch(data);
  const op2 = beginSiteOrderOp(ledger, data, 1, [12, 13, 11]);
  ledger = op2.ledger;
  data = op2.patch(data);

  // 另一组同时成功重排：[22, 21]
  const otherGroup = beginSiteOrderOp(ledger, data, 2, [22, 21]);
  ledger = otherGroup.ledger;
  data = otherGroup.patch(data);
  ledger = commitOptimisticOp(ledger, otherGroup.op);

  // op1 先失败：因为 op2 仍在途，不回退到旧顺序
  const fail1 = failOptimisticOp(ledger, op1.op);
  ledger = fail1.ledger;
  assert.equal(fail1.rollback, null);
  assert.deepEqual(siteOrder(data, 1), [12, 13, 11]);

  // op2 也失败：回滚到最初已确认顺序 [11, 12, 13]，而不是 op1 的失败中间态
  const fail2 = failOptimisticOp(ledger, op2.op);
  ledger = fail2.ledger;
  assert.ok(fail2.rollback);
  data = fail2.rollback(data);
  assert.deepEqual(siteOrder(data, 1), [11, 12, 13]);
  // 另一组成功的排序不受影响
  assert.deepEqual(siteOrder(data, 2), [22, 21]);
});

test("when first reorder succeeds and second fails, rollback stops at the first confirmed order", () => {
  let data = sampleData();
  let ledger = createOptimisticLedger("admin:blog:alice");

  const op1 = beginSiteOrderOp(ledger, data, 1, [12, 11, 13]);
  ledger = op1.ledger;
  data = op1.patch(data);

  const op2 = beginSiteOrderOp(ledger, data, 1, [12, 13, 11]);
  ledger = op2.ledger;
  data = op2.patch(data);

  ledger = commitOptimisticOp(ledger, op1.op);
  const fail2 = failOptimisticOp(ledger, op2.op);
  ledger = fail2.ledger;
  assert.ok(fail2.rollback);
  data = fail2.rollback(data);
  assert.deepEqual(siteOrder(data, 1), [12, 11, 13]);
});

test("out-of-order responses: newer success is not rolled back when an older request fails later", () => {
  let data = sampleData();
  let ledger = createOptimisticLedger("admin:blog:alice");

  const op1 = beginGroupOrderOp(ledger, data, [2, 1, 3]);
  ledger = op1.ledger;
  data = op1.patch(data);

  const op2 = beginGroupOrderOp(ledger, data, [2, 3, 1]);
  ledger = op2.ledger;
  data = op2.patch(data);
  assert.deepEqual(readEffectiveGroupOrder(data, ledger), [2, 3, 1]);

  // op2 先成功，随后 op1 才失败
  ledger = commitOptimisticOp(ledger, op2.op);
  const fail1 = failOptimisticOp(ledger, op1.op);
  ledger = fail1.ledger;
  assert.equal(fail1.rollback, null);
  assert.deepEqual(groupOrder(data), [2, 3, 1]);
});

test("group reorder failure rolls back only group order and preserves favorites", () => {
  let data = sampleData();
  let ledger = createOptimisticLedger("admin:blog:alice");

  const moveGroups = beginGroupOrderOp(ledger, data, [2, 1, 3]);
  ledger = moveGroups.ledger;
  data = moveGroups.patch(data);
  assert.deepEqual(groupOrder(data), [2, 1, 3]);

  const fav31 = beginFavoriteOp(ledger, data, 31, true);
  ledger = fav31.ledger;
  data = fav31.patch(data);
  ledger = commitOptimisticOp(ledger, fav31.op);

  const failed = failOptimisticOp(ledger, moveGroups.op);
  ledger = failed.ledger;
  data = failed.rollback(data);
  assert.deepEqual(groupOrder(data), [1, 2, 3]);
  assert.deepEqual(data.favorites, [11, 12, 21, 31]);
});

test("identity switch isolates optimistic rollback and server rebase keeps other in-flight ops", () => {
  let data = sampleData();
  let ledger = createOptimisticLedger("admin:blog:alice");

  const fav13 = beginFavoriteOp(ledger, data, 13, true);
  ledger = fav13.ledger;
  data = fav13.patch(data);
  assert.equal(readEffectiveFavorite(data, ledger, 13), true);

  // 服务端刷新返回（此时 13 仍在途，尚未落盘，而服务端已包含其他改动如 31 收藏）
  const serverSnapshot = { ...sampleData(), favorites: [11, 12, 21, 31] };
  const rebased = rebaseOptimisticLedger(ledger, serverSnapshot, "admin:blog:alice");
  ledger = rebased.ledger;
  assert.deepEqual(rebased.data.favorites, [11, 12, 21, 31, 13]);

  // 如果随后 13 失败，回滚到服务端最新基线（保留 31）
  const failed13 = failOptimisticOp(ledger, fav13.op);
  assert.deepEqual(failed13.rollback(rebased.data).favorites, [11, 12, 21, 31]);

  // 切换身份后，旧身份的失败操作不能回滚新身份的数据
  const bobLedger = ensureLedgerIdentity(ledger, "admin:blog:bob");
  const ignored = failOptimisticOp(bobLedger, fav13.op);
  assert.equal(ignored.rollback, null);
});
