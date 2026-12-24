export type SessionStatus = "checking" | "unavailable" | "ready";

export function SessionCheck({ status, retry }: { status: SessionStatus; retry: () => void }) {
  return (
    <div role="status">
      {status === "checking" ? "正在检查登录状态…" : (
        <>暂时无法验证登录状态，可继续浏览公开导航。 <button type="button" className="btn is-compact" onClick={retry}>重试验证</button></>
      )}
    </div>
  );
}
