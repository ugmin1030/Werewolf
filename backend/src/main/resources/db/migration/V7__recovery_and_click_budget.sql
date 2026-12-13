-- 기존 시각을 복원한 뒤부터는 확정 방문, 새 클릭과 최초 가입 커밋만 이 시계를 갱신한다.
ALTER TABLE guest_browser ADD COLUMN last_activity_at TIMESTAMPTZ;
UPDATE guest_browser b SET last_activity_at = greatest(
    b.issued_at,
    (SELECT max(v.confirmed_at) FROM guest_visit v WHERE v.browser_id=b.browser_id),
    (SELECT max(g.last_used_at) FROM guest_account g WHERE g.browser_id=b.browser_id),
    r.last_signup
)
FROM (SELECT x.browser_id,max(s.completed_at) AS last_signup
      FROM guest_browser x LEFT JOIN registration s ON s.browser_hash=x.identifier_hash
      GROUP BY x.browser_id) r
WHERE b.browser_id=r.browser_id;
ALTER TABLE guest_browser ALTER COLUMN last_activity_at SET NOT NULL,
                          ALTER COLUMN last_activity_at SET DEFAULT clock_timestamp();
CREATE INDEX guest_browser_cleanup ON guest_browser(last_activity_at, browser_id);

-- V6에는 원래 요청의 초대 입력이 없었으므로 과거 행에 추정값을 채우지 않는다.
ALTER TABLE registration ADD COLUMN invitation_digest BYTEA CHECK (octet_length(invitation_digest)=32);

-- 소유권 이전과 함께 이동하는 요청 예산. 이전 점수·버전은 건드리지 않는다.
ALTER TABLE activity_owner ADD COLUMN click_ready_at TIMESTAMPTZ NOT NULL DEFAULT '-infinity';
