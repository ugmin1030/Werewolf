-- 브라우저는 여러 세대의 게스트가 공유하는 잠금 대상이다. 식별자 원문은 저장하지 않는다.
CREATE TABLE guest_browser (
    browser_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    identifier_hash BYTEA NOT NULL UNIQUE CHECK (octet_length(identifier_hash) = 32)
);

CREATE TABLE guest_account (
    guest_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    browser_id BIGINT NOT NULL REFERENCES guest_browser (browser_id),
    route TEXT NOT NULL CHECK (route = 'DIRECT'),
    last_used_at TIMESTAMPTZ NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    ended_at TIMESTAMPTZ,
    CHECK (expires_at = last_used_at + INTERVAL '168 hours'),
    CHECK (ended_at IS NULL OR ended_at >= last_used_at)
);

-- 아직 종료 처리되지 않은 만료 행도 한 자리를 차지한다. 교체 시 반드시 이전 행부터 종료한다.
CREATE UNIQUE INDEX guest_account_one_open_per_browser
    ON guest_account (browser_id) WHERE ended_at IS NULL;

-- 최신 순서만으로는 더 큰 순서를 붙여 재전송된 예전 요청 ID를 구분할 수 없다.
-- 게스트 교체·정리 후에도 브라우저 단위로 이미 적용한 접속을 판별한다.
CREATE TABLE guest_visit (
    browser_id BIGINT NOT NULL REFERENCES guest_browser (browser_id),
    request_id UUID NOT NULL,
    visit_order BIGINT NOT NULL CHECK (visit_order > 0),
    PRIMARY KEY (browser_id, request_id),
    UNIQUE (browser_id, visit_order)
);
