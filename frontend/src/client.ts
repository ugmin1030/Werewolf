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

const state = () => request<Session>("state");
const visitKey = "werewolf.visit";
type Intent = { requestId: string; order?: number; invitation: string | null; refresh: boolean };

function pendingVisit(): Intent | null {
  const value = localStorage.getItem(visitKey);
  return value ? JSON.parse(value) : null;
}

function beginVisit(refresh: boolean): Intent {
  const entry = { requestId: crypto.randomUUID(), invitation: invitation(), refresh };
  localStorage.setItem(visitKey, JSON.stringify(entry));
  return entry;
}

// Web Lock 안에서 최초 전송 전에 순서를 저장한다. 서버가 이미 커밋했어도 재시도 본문은 같다.
// 새 탭이 다른 방문을 기록하거나 완료하면 이전 문서는 더 이상 순서를 받을 수 없다.
async function confirmVisit(entry: Intent) {
  let current = await state();
  if (entry.order !== undefined && ((entry.order === 0) !== !!current.nickname || entry.order > current.next)) {
    // 자격 또는 쿠키 세대가 바뀐 뒤에는 과거 접속을 새 주체에게 적용하지 않는다.
    localStorage.removeItem(visitKey);
    return current;
  }
  if (!current.nickname && !current.next) {
    current = await request<Session>("browser", {});
  }
  if (entry.order === undefined) {
    entry.order = current.next;
    localStorage.setItem(visitKey, JSON.stringify(entry));
  }
  const result = await request<Session>("visits", entry);
  localStorage.removeItem(visitKey);
  events?.postMessage("changed");
  return result;
}

async function visibleDocument() {
  if (window.top !== window.self) throw new Problem("FRAME");
  if (document.visibilityState === "visible") return;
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

// 초기 시도 자체와 진행 중인 Promise는 수명이 다르다. 실패 시 Promise만 버린다.
let initial: Promise<Session> | undefined;
let opening: string | undefined;
export function openDocument() {
  initial ??= visibleDocument().then(() => withLock(async () => {
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    if (nav?.type === "back_forward" || (document as Document & { wasDiscarded?: boolean }).wasDiscarded) {
      return state();
    }
    if (!opening) {
      const reload = nav?.type === "reload";
      const entry = (reload && pendingVisit()) || beginVisit(reload);
      opening = entry.requestId;
    }
    const pending = pendingVisit();
    return pending?.requestId === opening ? confirmVisit(pending) : state();
  })).catch((e) => { initial = undefined; throw e; });
  return initial;
}

// 폴링·탭 알림·뒤로 가기에는 접속 확정이나 기한 연장이 없다.
export function sync() {
  return withLock(state);
}

async function prepare() {
  const pending = pendingVisit();
  const current = pending ? await confirmVisit(pending) : await state();
  return current.actor ? current : confirmVisit(beginVisit(true));
}

// 회원 인증이 끝난 메인과 직접 사용자 동작에서만 호출한다.
export function prepareGuest() {
  return withLock(prepare);
}

type PendingClick = { actor: string; requestId: string };
async function finishClick(actor: string | null): Promise<Receipt | undefined> {
  const value = localStorage.getItem(waiting);
  if (!value) return;
  const prior: PendingClick = JSON.parse(value);
  if (prior.actor !== actor) {
    // 오래된 탭의 늦은 클릭이 현재 탭의 미확정 요청을 지울 수 없도록 DB 상태를 확인한다.
    if ((await state()).actor !== actor) throw new Problem("STALE");
    localStorage.removeItem(waiting);
    return;
  }
  try {
    const receipt = await request<Receipt>("clicks", prior);
    localStorage.removeItem(waiting);
    return receipt;
  } catch (e) {
    if (e instanceof Problem && ["STALE","BROWSER","RATE"].includes(e.message)) {
      localStorage.removeItem(waiting);
    }
    throw e;
  }
}

export function play(actor: string) {
  const requestId = crypto.randomUUID();
  return withLock(async () => {
    const pending = pendingVisit();
    if (pending && (await confirmVisit(pending)).actor !== actor) throw new Problem("STALE");
    await finishClick(actor);
    localStorage.setItem(waiting, JSON.stringify({ actor, requestId }));
    const result = await finishClick(actor);
    events?.postMessage("changed");
    return result;
  });
}

export function authenticate(register: boolean, nickname: string, password: string) {
  return withLock(async () => {
    const saved = register ? sessionStorage.getItem(signup) : null;
    const pending = pendingVisit();
    let current = pending ? await confirmVisit(pending) : await state();
    if (current.nickname && !saved) return current;
    // 이미 커밋됐을 수 있는 가입은 불필요한 G2 생성보다 기존 결과 확인이 우선이다.
    if (!current.actor && !saved) current = await prepare();
    try { await finishClick(current.actor); } catch { throw new Problem("RETRY"); }
    const id = saved ?? crypto.randomUUID();
    if (register) sessionStorage.setItem(signup, id);
    const matches = (s: Session) => s.nickname?.toLowerCase() === nickname.toLowerCase();
    try {
      await request(register ? "register" : "login", { nickname, password, requestId: id, invitation: invitation() });
    } catch (e) {
      // 429·유실·일시 장애는 가입 실패의 증거가 아니다. 명확한 신규 입력 거절만 폐기한다.
      if (register && e instanceof Problem && ["NAME","LENGTH","CHARACTER","TAKEN","INPUT"].includes(e.message)) {
        sessionStorage.removeItem(signup);
      }
      if (!(e instanceof Problem) || !["RETRY","STALE","RATE","DENIED"].includes(e.message)) throw e;
      const after = await state();
      if (!matches(after)) {
        if (register && e.message === "STALE" && !after.actor) await prepare();
        throw e;
      }
      current = after;
    }
    if (!matches(current)) current = await state();
    if (!matches(current)) throw new Problem("RETRY");
    sessionStorage.removeItem(signup);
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
