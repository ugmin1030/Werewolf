-- HTTP 브라우저 귀속과 순서. 미등록 쿠키로는 이 행을 등록하지 않는다.
ALTER TABLE guest_browser ADD COLUMN issued_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp();
ALTER TABLE guest_browser ADD COLUMN next_visit BIGINT NOT NULL DEFAULT 1 CHECK (next_visit > 0);
UPDATE guest_browser b SET next_visit = COALESCE(
    (SELECT max(visit_order) + 1 FROM guest_visit WHERE browser_id=b.browser_id), 1);
ALTER TABLE guest_visit ADD COLUMN confirmed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp();
CREATE INDEX guest_ended ON guest_account(ended_at) WHERE ended_at IS NOT NULL;
CREATE INDEX guest_expires ON guest_account(expires_at) WHERE ended_at IS NULL;
