export type Session = {
  actor: string | null;
  nickname: string | null;
  invitation: string | null;
  next: number;
  score: number;
  revision: number;
};

export type Place = { rank: number; nickname: string; score: number };
type Receipt = Pick<Session, "actor" | "score" | "revision">;
export type Page = "home" | "login" | "register" | "board" | "diary";

const invitation = () => new URL(location.href).searchParams.get("invite");
const waiting = "werewolf.pending";
const signup = "werewolf.signup";
const lock = "werewolf.account";
const events = typeof BroadcastChannel === "function" ? new BroadcastChannel(lock) : null;

export class Problem extends Error {}

function csrf() {
  const value = document.cookie.split("; ").find((c) => c.startsWith("__Host-XSRF-TOKEN="));
  return value?.slice(value.indexOf("=") + 1) ?? "";
}

// 통신 오류와 일시 장애에서만 한 번 재시도한다. 본문과 요청 ID는 바꾸지 않는다.
async function request<T>(path: string, data?: object, retry = true): Promise<T> {
  const post = data !== undefined;
  try {
    const res = await fetch("/api/" + path, {
      method: post ? "POST" : "GET",
      cache: "no-store",
      credentials: "same-origin",
      signal: AbortSignal.timeout(15000),
      headers: post ? { "Content-Type": "application/json", "X-XSRF-TOKEN": csrf() } : {},
      body: post ? JSON.stringify(data) : undefined,
    });
    const text = await res.text();
    if (res.status >= 500) throw new Problem("RETRY");
    if (!res.ok) throw new Problem((text && JSON.parse(text).code) || "RETRY");
    return (text ? JSON.parse(text) : undefined) as T;
  } catch (error) {
    if (error instanceof Problem && error.message !== "RETRY") throw error;
    if (retry) return request<T>(path, data, false);
    throw new Problem("RETRY");
  }
}

export function page(): Page {
  const key = location.hash.slice(1);
  return key === "login" || key === "register" || key === "board" || key === "diary" ? key : "home";
}

export function go(target: Page, replace = false) {
  history[replace ? "replaceState" : "pushState"](null, "", location.pathname + location.search +
    (target === "home" ? "" : "#" + target));
  dispatchEvent(new Event("werewolf:navigate"));
}

export function listen(callback: () => void) {
  events?.addEventListener("message", callback);
  return () => events?.removeEventListener("message", callback);
}

function withLock<T>(operation: () => Promise<T>): Promise<T> {
  return navigator.locks.request(lock, { mode: "exclusive" }, operation);
}

async function state() {
  try { return await request<Session>("state"); }
  catch (e) {
    if (e instanceof Problem && e.message === "EXPIRED") return request<Session>("state");
    throw e;
  }
}

async function enter(mode: "new" | "refresh" | "read") {
  let current = await state();
  if (mode === "read" && current.actor) return current;
  if (!current.nickname && !current.next) current = await request<Session>("browser", {});
  if (mode === "read" && current.actor) return current;
  const body = { requestId: crypto.randomUUID(), order: current.next, invitation: invitation(), refresh: mode !== "new" };
  const result = await request<Session>("visits", body);
  events?.postMessage("changed");
  return result;
}

// 문서당 한 번만 실제 진입을 확정한다. StrictMode 재마운트와 BFCache 복귀는 새 진입이 아니다.
let initial: Promise<Session> | undefined;
export function openDocument() {
  if (!initial) {
    initial = (async () => {
      if (window.top !== window.self) throw new Problem("FRAME");
      if (document.visibilityState !== "visible") {
        await new Promise<void>((resolve) => {
          const visible = () => {
            if (document.visibilityState === "visible") {
              document.removeEventListener("visibilitychange", visible);
              resolve();
            }
          };
          document.addEventListener("visibilitychange", visible);
          visible();
        });
      }
      const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
      const kind = nav?.type === "back_forward" || (document as Document & { wasDiscarded?: boolean }).wasDiscarded
        ? "read" : nav?.type === "reload" ? "refresh" : "new";
      return withLock(() => enter(kind));
    })().catch((e) => { initial = undefined; throw e; });
  }
  return initial;
}

export function sync() {
  return withLock(() => enter("read"));
}

// 이전 탭의 미완료 쓰기가 있으면 같은 계정·클릭 ID로 확정 여부를 먼저 확인한다.
async function finishClick(): Promise<Receipt | undefined> {
  const value = localStorage.getItem(waiting);
  if (!value) return;
  try {
    const receipt = await request<Receipt>("clicks", JSON.parse(value));
    localStorage.removeItem(waiting);
    return receipt;
  } catch (e) {
    if (e instanceof Problem && ["STALE", "EXPIRED", "BROWSER"].includes(e.message)) {
      localStorage.removeItem(waiting);
    }
    throw e;
  }
}

export function play(actor: string) {
  const requestId = crypto.randomUUID();
  return withLock(async () => {
    await finishClick();
    localStorage.setItem(waiting, JSON.stringify({ actor, requestId }));
    const result = await finishClick();
    events?.postMessage("changed");
    return result;
  });
}

export function authenticate(register: boolean, nickname: string, password: string) {
  return withLock(async () => {
    try { await finishClick(); } catch { throw new Problem("RETRY"); }
    // 긴 입력 중 쿠키나 게스트가 만료되면 현재 URL로 새 게스트를 준비한다.
    // 커밋 결과가 불명확한 재시도는 서버에서 기존 결과를 먼저 확인한다.
    if (!register || !sessionStorage.getItem(signup)) {
      const current = await state();
      if (current.nickname) return current;
      if (!current.actor) await enter("refresh");
    }
    const id = sessionStorage.getItem(signup) ?? crypto.randomUUID();
    if (register) sessionStorage.setItem(signup, id);
    try {
      await request(register ? "register" : "login", { nickname, password, requestId: id, invitation: invitation() });
    } catch (e) {
      if (e instanceof Problem && e.message !== "RETRY") sessionStorage.removeItem(signup);
      throw e;
    }
    sessionStorage.removeItem(signup);
    const current = await state();
    events?.postMessage("changed");
    return current;
  });
}

// 화면 이동·공유처럼 실제 사용자 동작에서만 호출한다. 0은 게스트 접속으로 적용되지 않는다.
export function interact() {
  return withLock(() => request<Session>("visits", { order: 0, requestId: crypto.randomUUID() }));
}

export function readPage(target: "board" | "diary") {
  return withLock(() => request<Place[] | string[]>(target));
}

export function mergeScore(current: Session | undefined, receipt: Receipt) {
  if (!current || current.actor !== receipt.actor || current.revision > receipt.revision) return current;
  return { ...current, score: receipt.score, revision: receipt.revision };
}
