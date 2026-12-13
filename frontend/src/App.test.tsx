import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { App } from "./App";

afterEach(cleanup);

test("진입 화면에 프로젝트 제목을 표시한다", () => {
  render(<App />);

  const title = screen.getByRole("heading", { level: 1 });
  expect(title.textContent).toBe("늑대인간 감염시키기");
});
