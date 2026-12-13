-- 회원과 초대는 1:1이다. 회원 행 자체에 불변의 고유 코드를 둬서 초대 없는 회원이 생기지 않는다.
CREATE TABLE member_account (
    member_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nickname TEXT NOT NULL CHECK (nickname COLLATE "C" ~ '^[가-힣A-Za-z0-9]{2,12}$'),
    password_hash TEXT NOT NULL,
    invitation UUID NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX member_nickname_folded ON member_account (lower(nickname COLLATE "C"));

ALTER TABLE guest_account DROP CONSTRAINT guest_account_route_check;
ALTER TABLE guest_account ADD COLUMN inviter_id UUID REFERENCES member_account;
ALTER TABLE guest_account ADD CONSTRAINT guest_route_owner CHECK (
    (route = 'DIRECT' AND inviter_id IS NULL) OR
    (route = 'INVITE' AND inviter_id IS NOT NULL)
);
