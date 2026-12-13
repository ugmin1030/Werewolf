import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { authenticate, go, interact, listen, mergeScore, openDocument, page, play, Problem, readPage, sync, prepareGuest } from "./client";
import type { Place, Session } from "./client";

const errors: Record<string, string> = {
  LOGIN: "닉네임 혹은 비밀번호를 확인해주세요.",
  NAME: "닉네임은 한글·영문·숫자만 사용해 2~12자로 입력해 주세요. 공백은 사용할 수 없어요.",
  TAKEN: "이미 사용 중인 닉네임입니다. 다른 닉네임을 입력해 주세요.",
  LENGTH: "비밀번호는 15~64자로 입력해 주세요.",
  CHARACTER: "비밀번호에서 줄바꿈·탭·제어 문자를 제거해 주세요. 일반 공백은 사용할 수 있어요.",
  RETRY: "일시적으로 요청을 처리할 수 없습니다. 잠시 후 다시 시도해 주세요.",
};

function expired(e: unknown) {
  return e instanceof Problem && ["EXPIRED", "LOGIN_REQUIRED"].includes(e.message);
}

function AccountForm({ register, ready, offline, done, recover }: {
  register: boolean; ready: boolean; offline: boolean;
  done: (session: Session) => void; recover: (error: unknown) => void;
}) {
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !ready) return;
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError("");
    try {
      done(await authenticate(register, String(form.get("nickname")), String(form.get("password"))));
    } catch (e) {
      if (expired(e)) recover(e);
      setError((e instanceof Problem && errors[e.message]) || errors.RETRY);
    } finally { setPending(false); }
  }
  return (
    <main className="account">
      <form onSubmit={submit} aria-label={register ? "회원가입" : "로그인"} autoComplete="on">
        <h1>{register ? "회원가입" : "로그인"}</h1>
        <label><span className="sr">닉네임</span>
          <input name="nickname" placeholder="닉네임" autoComplete="username" autoCapitalize="none"
            spellCheck={false} aria-describedby="error" />
        </label>
        <label><span className="sr">비밀번호</span>
          <input name="password" type="password" placeholder="비밀번호"
            autoComplete={register ? "new-password" : "current-password"} aria-describedby="error" />
        </label>
        <div className="error" id="error" role="alert">{error || (!ready && offline ? errors.RETRY : "")}</div>
        <button className="confirm" type="submit" disabled={pending || !ready}>확인</button>
        {!register && <a href="#register">회원가입</a>}
      </form>
    </main>
  );
}

function Home({ session, update, recover, done }: {
  session?: Session;
  update: (r: Awaited<ReturnType<typeof play>>) => void;
  recover: (error: unknown) => void;
  done: (s: Session) => void;
}) {
  const [notice, setNotice] = useState("");
  const clear = useRef(0);
  useEffect(() => () => window.clearTimeout(clear.current), []);
  async function copy() {
    try {
      if (!session?.invitation) return;
      void interact().catch(recover);
      const url = new URL("/", location.origin);
      url.searchParams.set("invite", session.invitation);
      await navigator.clipboard.writeText(url.href);
      setNotice("초대 링크가 복사되었습니다.");
    } catch { setNotice("초대 링크를 복사하지 못했습니다."); }
    window.clearTimeout(clear.current);
    clear.current = window.setTimeout(() => setNotice(""), 2500);
  }
  function show(target: "board" | "diary") {
    if (!session?.nickname) return go("login");
    void interact().then(() => go(target)).catch(recover);
  }
  return (
    <main className="home">
      <h1 className="sr">늑대인간 감염시키기</h1>
      <output aria-label="인간성">{session?.score || "늑대인간을 클릭하세요"}</output>
      <nav aria-label="공책">
        <button onClick={() => show("board")}>
          <img src="/art/board.png" alt="" /><span>게시판</span>
        </button>
        <button onClick={() => show("diary")}>
          <img src="/art/diary.png" alt="" /><span>일기장</span>
        </button>
      </nav>
      <button className="identity" onClick={session?.nickname ? copy : () => go("login")}>
        {session?.nickname || "로그인"}
      </button>
      <div className="figure">
        <button className="wolf" aria-label="늑대인간 사회생활" disabled={!session} onClick={() => {
          if (session?.actor) void play(session.actor).then(update).catch(recover);
          else if (session) void prepareGuest().then(fresh => {
            done(fresh);
            if (fresh.actor && !fresh.nickname) return play(fresh.actor).then(update);
          }).catch(recover);
        }}>
          <img src="/art/wolf.png" alt="" draggable="false" />
        </button>
        <div className="notice" role="status">{notice}</div>
      </div>
    </main>
  );
}

function Notebook({ target, recover }: { target: "board" | "diary"; recover: (error: unknown) => void }) {
  const [data, setData] = useState<string[] | Place[]>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let valid = true;
    void readPage(target).then(rows => { if (valid) setData(rows); }).catch((e) => {
      if (!valid) return;
      if (expired(e)) recover(e);
      else setFailed(true);
    });
    return () => { valid = false; };
  }, [target, recover]);
  return (
    <main className={target}>
      <h1 className="sr">{target === "board" ? "게시판" : "일기장"}</h1>
      <button className="close" aria-label="메인으로" onClick={() => go("home")}>X</button>
      {failed ? <p role="alert">{errors.RETRY}</p> : target === "board" ?
        <div className="sign"><img src="/art/board.png" alt="" />
          <div className="ranking" tabIndex={0} aria-label="인간성 순위">
            <table>
              <thead><tr><th>순위</th><th>닉네임</th><th>인간성</th></tr></thead>
              <tbody>{(data as Place[] | undefined)?.map(row =>
                <tr key={row.nickname}><td>{row.rank}</td><td title={row.nickname}>{row.nickname}</td><td>{row.score}</td></tr>)}
              </tbody>
            </table>
          </div>
        </div> :
        <>
          <div className="rings" aria-hidden="true">{Array.from({ length: 10 }, (_, i) =>
            <img key={i} src="/art/ring.png" alt="" />)}</div>
          <ol tabIndex={0} aria-label="최근 일기">{(data as string[] | undefined)?.map((entry, i) =>
            <li key={i} title={entry}>{entry}</li>)}</ol>
        </>}
    </main>
  );
}

export function App() {
  const [session, setSession] = useState<Session>();
  const [current, setPage] = useState(page);
  const [failures, setFailures] = useState(0);
  const initialized = useRef(false);
  // 다음 조회를 시작했어도 권한 판단을 받기 전까지 앞선 401은 유효하다.
  // 새 상태를 실제 반영한 뒤에만 더 오래된 응답을 버린다.
  const generation = useRef(0);
  const applied = useRef(0);
  const wasMember = useRef(false);
  const needsGuest = useRef(false);

  // 이미 받은 만료 판정은 뒤따르는 상태 조회나 신규 게스트 준비가 실패해도 번복하지 않는다.
  const invalidate = useCallback((ticket = ++generation.current) => {
    applied.current = ticket;
    wasMember.current = false;
    setSession(undefined);
    const target = page();
    needsGuest.current = target === "home";
    if (target === "board" || target === "diary") go("login", true);
  }, []);

  const receive = useCallback((fresh: Session, ticket = ++generation.current) => {
    applied.current = ticket;
    setFailures(0);
    setSession(old => old?.actor === fresh.actor && old && old.revision > fresh.revision ? old : fresh);
    wasMember.current = !!fresh.nickname;
    needsGuest.current = false;
    const target = page();
    if (!fresh.nickname && (target === "board" || target === "diary")) go("login", true);
    if (fresh.nickname && (target === "login" || target === "register")) go("home", true);
  }, []);

  const refresh = useCallback(() => {
    const ticket = ++generation.current;
    async function load() {
      const fresh = await (initialized.current ? sync() : openDocument());
      if (ticket < applied.current) return;
      initialized.current = true;
      if (wasMember.current && !fresh.nickname) invalidate(ticket);
      if (needsGuest.current && !fresh.actor && page() === "home") {
        const guest = await prepareGuest();
        if (ticket >= applied.current) receive(guest, ticket);
      } else {
        receive(fresh, ticket);
      }
    }
    void load().catch(e => {
      if (ticket < applied.current) return;
      if (expired(e)) invalidate(ticket);
      setFailures(n => n + 1);
    });
  }, [invalidate, receive]);

  const recover = useCallback((error: unknown) => {
    if (expired(error)) invalidate();
    refresh();
  }, [invalidate, refresh]);

  useEffect(() => {
    if (!failures) return;
    const timer = window.setTimeout(() => {
      if (document.visibilityState === "visible") refresh();
    }, Math.min(30000, 1500 * 2 ** (failures - 1)));
    return () => window.clearTimeout(timer);
  }, [failures, refresh]);

  useEffect(() => {
    function navigate() { setPage(page()); }
    function back() { navigate(); refresh(); }
    function visible() { if (document.visibilityState === "visible") refresh(); }
    function restored(e: PageTransitionEvent) { if (e.persisted) back(); }
    refresh();
    const unlisten = listen(visible);
    const timer = window.setInterval(visible, 60000);
    window.addEventListener("online", refresh);
    window.addEventListener("pageshow", restored);
    window.addEventListener("popstate", back);
    window.addEventListener("hashchange", navigate);
    window.addEventListener("werewolf:navigate", navigate);
    document.addEventListener("visibilitychange", visible);
    return () => {
      applied.current = ++generation.current;
      unlisten();
      window.clearInterval(timer);
      window.removeEventListener("online", refresh);
      window.removeEventListener("pageshow", restored);
      window.removeEventListener("popstate", back);
      window.removeEventListener("hashchange", navigate);
      window.removeEventListener("werewolf:navigate", navigate);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [refresh]);

  const restricted = current === "diary" || current === "board";
  if (restricted && session?.nickname) return <Notebook key={current + session.actor} target={current} recover={recover} />;
  if (restricted || current === "login" || current === "register") {
    return <AccountForm key={current} register={current === "register"} ready={!!session}
      offline={failures > 0} done={receive} recover={recover} />;
  }
  return <>
    <Home key={session?.actor} session={session} recover={recover} done={receive}
      update={r => { if (r) setSession(s => mergeScore(s, r)); }} />
    {failures > 0 && <p className="offline" role="alert">{errors.RETRY}</p>}
  </>;
}
