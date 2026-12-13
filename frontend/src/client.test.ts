import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Session } from "./client";

const guest: Session = { actor: "current", nickname: null, invitation: null, next: 4, score: 0, revision: 0 };
const empty = { ...guest, actor: null };
const member = { ...guest, actor: "member", nickname: "Test", next: 0 };
const answer = (value?: unknown, status = 200) =>
  new Response(value === undefined ? "" : JSON.stringify(value), { status });
const failure = () => answer({ code: "RETRY" }, 503);
const send = vi.fn<(url: string, init: RequestInit) => Response>();
const sent = (path: string) => send.mock.calls.filter(([url]) => url === "/api/" + path)
  .map(([, init]) => JSON.parse(String(init.body)));

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal("BroadcastChannel", undefined);
  vi.stubGlobal("fetch", send);
  Object.defineProperty(navigator, "locks", { configurable: true, value: {
    request: (_: string, _options: LockOptions, operation: () => unknown) => operation(),
  } });
  Object.defineProperty(performance, "getEntriesByType", { configurable: true, value: () => [] });
  history.replaceState(null, "", "/?invite=test");
});
afterEach(() => {
  vi.unstubAllGlobals();
  send.mockReset();
  localStorage.clear();
  sessionStorage.clear();
  history.replaceState(null, "", "/");
});

test("한 문서의 실패한 최초 방문은 StrictMode와 복구 뒤에도 같은 요청과 순서다", async () => {
  const client = await import("./client");
  let down = true;
  send.mockImplementation(url => url.endsWith("state") ? answer(guest) : down ? failure() : answer(guest));
  const first = client.openDocument();
  expect(client.openDocument()).toBe(first);
  await expect(first).rejects.toThrow("RETRY");
  down = false;
  await client.openDocument();
  const visits = sent("visits");
  expect(visits).toHaveLength(3);
  expect(visits.every(v => v.requestId === visits[0].requestId && v.order === 4)).toBe(true);
});

test("다른 탭의 새 방문 뒤에는 순서 발급 전 실패한 옛 탭도 방문을 다시 보내지 않는다", async () => {
  const first = await import("./client");
  send.mockImplementation(failure);
  await expect(first.openDocument()).rejects.toThrow("RETRY");
  vi.resetModules();
  const second = await import("./client");
  send.mockImplementation(() => answer(guest));
  await second.openDocument();
  await first.openDocument();
  expect(sent("visits")).toHaveLength(1);
});

test("자동 동기화는 게스트가 없어도 방문하거나 쿠키를 발급하지 않는다", async () => {
  const client = await import("./client");
  send.mockImplementation(() => answer({ ...empty, next: 0 }));
  await client.sync();
  expect(send.mock.calls.map(c => c[0])).toEqual(["/api/state"]);
});

test("이전 세대의 미확정 클릭은 현 세대의 첫 클릭을 소비하지 않는다", async () => {
  const client = await import("./client");
  localStorage.setItem("werewolf.pending", JSON.stringify({actor:"past",requestId:crypto.randomUUID()}));
  send.mockImplementation((url, init) => url.endsWith("state") ? answer(guest) :
    JSON.parse(String(init.body)).actor === "past" ? answer({ code:"STALE" },409) : answer({...guest,score:1,revision:1}));
  expect((await client.play("current"))?.revision).toBe(1);
  expect(sent("clicks").filter(c => c.actor === "current")).toHaveLength(1);
});

test("선행 클릭 두 번 실패와 가입 재시도는 동일 요청을 확인할 때까지 가입을 보류한다", async () => {
  const client = await import("./client");
  send.mockImplementation(url => url.endsWith("state") ? answer(guest) : failure());
  await expect(client.play("current")).rejects.toThrow("RETRY");
  await expect(client.authenticate(true,"Test",crypto.randomUUID())).rejects.toThrow("RETRY");
  expect(sent("register")).toHaveLength(0);
  expect(sent("clicks")).toHaveLength(4);
  expect(new Set(sent("clicks").map(c => c.requestId)).size).toBe(1);
});

test("가입 후 조회 유실과 인증 제한이 이어져도 원래 가입 처리 ID를 유지한다", async () => {
  const client = await import("./client");
  const pass = crypto.randomUUID();
  let submitted = false;
  let phase = 0;
  send.mockImplementation(url => {
    if (url.endsWith("state")) return !submitted ? answer(guest) : phase === 0 ? failure() :
      phase === 2 && sent("register").length === 3 ? answer(member) : answer(guest);
    submitted = true;
    return phase === 1 ? answer({code:"RATE"},429) : answer();
  });
  await expect(client.authenticate(true,"Test",pass)).rejects.toThrow();
  phase = 1;
  await expect(client.authenticate(true,"Test",pass)).rejects.toThrow();
  phase = 2;
  expect((await client.authenticate(true,"Test",pass)).nickname).toBe("Test");
  expect(new Set(sent("register").map(r => r.requestId)).size).toBe(1);
});

test("로그인 성공 응답 유실 후 이미 인증된 세션을 다시 확인한다", async () => {
  const client = await import("./client");
  let logged = false;
  send.mockImplementation(url => {
    if (url.endsWith("state")) return answer(logged ? member : guest);
    logged = true;
    return failure();
  });
  expect((await client.authenticate(false,"test",crypto.randomUUID())).nickname).toBe("Test");
});
