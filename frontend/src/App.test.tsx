import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { App } from "./App";
import { mergeScore, openDocument, Problem, readPage, sync } from "./client";

vi.mock("./client", async (load) => {
  const client = await load<typeof import("./client")>();
  return {
    ...client,
    openDocument: vi.fn(() => new Promise(() => {})),
    readPage: vi.fn(),
    sync: vi.fn(),
    listen: () => () => {},
  };
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  history.replaceState(null, "", "/");
});

test("진입 화면의 제목과 클릭 안내가 보인다", () => {
  render(<App />);
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("늑대인간 감염시키기");
  expect(screen.getByText("늑대인간을 클릭하세요")).toBeTruthy();
  expect(screen.getByRole("button", { name: "늑대인간 사회생활" })).toBeTruthy();
});

test("게스트가 일기장을 누르면 레이블이 있는 로그인 폼으로 이동한다", () => {
  render(<App />);
  fireEvent.click(screen.getByRole("button", { name: "일기장" }));
  expect(screen.getByLabelText("닉네임")).toBeTruthy();
  expect(screen.getByLabelText("비밀번호")).toBeTruthy();
  expect(screen.getByText("확인")).toBeTruthy();
  expect(screen.getByText("회원가입")).toBeTruthy();
});

test("이전 게스트와 늦은 응답은 점수를 덮어쓰지 않는다", () => {
  const current = { actor: "a", nickname: null, invitation: null, score: 5, revision: 2, next: 1 };
  expect(mergeScore(current, { actor: "b", revision: 100, score: 700 })).toBe(current);
  expect(mergeScore(current, { actor: "a", revision: 1, score: 1 })).toBe(current);
  expect(mergeScore(current, { actor: "a", revision: 3, score: 7 })?.score).toBe(7);
});

test("두 조회가 겹쳐도 만료 응답을 뒤따른 일시 장애가 기존 일기를 남기지 않는다", async () => {
  history.replaceState(null, "", "/#diary");
  vi.mocked(openDocument).mockResolvedValueOnce({
    actor: "prior", nickname: "이전", invitation: null, score: 1, revision: 1, next: 0,
  });
  vi.mocked(readPage).mockResolvedValueOnce(["이웃에게 먼저 인사했다."]);
  render(<App />);
  await screen.findByText("이웃에게 먼저 인사했다.");
  vi.mocked(sync).mockRejectedValueOnce(new Problem("EXPIRED")).mockRejectedValueOnce(new Problem("RETRY"));
  await act(async () => {
    window.dispatchEvent(new Event("online"));
    document.dispatchEvent(new Event("visibilitychange"));
  });
  expect(sync).toHaveBeenCalledTimes(2);
  expect(screen.queryByText("이웃에게 먼저 인사했다.")).toBeNull();
  expect(location.hash).toBe("#login");
});

test("이미 새 회원으로 갱신했으면 이전 조회의 늦은 만료 응답을 무시한다", async () => {
  const member = { actor: "a", nickname: "이전", invitation: null, score: 1, revision: 1, next: 0 };
  vi.mocked(openDocument).mockResolvedValueOnce(member);
  render(<App />);
  await screen.findByText("이전");
  let expire!: () => void;
  vi.mocked(sync).mockImplementationOnce(() => new Promise((_, reject) => {
    expire = () => reject(new Problem("EXPIRED"));
  })).mockResolvedValueOnce({ ...member, actor: "b", nickname: "현재" });
  await act(async () => {
    window.dispatchEvent(new Event("online"));
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await screen.findByText("현재");
  await act(async () => expire());
  expect(screen.getByText("현재")).toBeTruthy();
});
