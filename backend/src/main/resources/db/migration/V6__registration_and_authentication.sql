-- 부모가 없는 행도 최초 감염 한 건이다. 가입 이후에는 앱에 변경 경로를 제공하지 않는다.
CREATE TABLE infection (
    member_id UUID PRIMARY KEY REFERENCES member_account,
    parent_id UUID REFERENCES member_account,
    CHECK (parent_id IS DISTINCT FROM member_id)
);
INSERT INTO infection SELECT member_id, NULL FROM member_account;
CREATE INDEX infection_by_parent ON infection(parent_id);
INSERT INTO activity_owner(member_id) SELECT member_id FROM member_account;
ALTER TABLE member_account ADD CONSTRAINT member_infected
    FOREIGN KEY(member_id) REFERENCES infection(member_id) DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE registration (
    request_id UUID PRIMARY KEY,
    browser_hash BYTEA NOT NULL CHECK (octet_length(browser_hash)=32),
    old_guest UUID NOT NULL UNIQUE,
    member_id UUID NOT NULL UNIQUE REFERENCES member_account,
    completed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
-- Spring Session의 자동 last access와 분리한 실제 활동 만료 기준
CREATE TABLE login_grant (
    grant_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    member_id UUID NOT NULL REFERENCES member_account,
    started_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp(),
    active_at TIMESTAMPTZ NOT NULL DEFAULT statement_timestamp()
);
CREATE TABLE auth_attempt (
    bucket TEXT PRIMARY KEY,
    period TIMESTAMPTZ NOT NULL,
    attempts INTEGER NOT NULL
);
CREATE TABLE cleanup_run (
    slot TIMESTAMPTZ PRIMARY KEY,
    finished_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    removed INTEGER NOT NULL
);
CREATE TABLE interaction (
    grant_id UUID NOT NULL REFERENCES login_grant ON DELETE CASCADE,
    request_id UUID NOT NULL,
    PRIMARY KEY(grant_id, request_id)
);
CREATE INDEX grant_expiry ON login_grant(active_at);
