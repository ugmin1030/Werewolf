import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { App } from "./App";
import { mergeScore } from "./client";

vi.mock("./client", async (load) => {
  const client = await load<typeof import("./client")>();
  return {
    ...client,
    openDocument: () => new Promise(() => {}),
    listen: () => () => {},
  };
});
afterEach(() => {
  cleanup();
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
