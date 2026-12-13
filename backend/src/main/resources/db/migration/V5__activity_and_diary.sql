-- 한 소유권 행과 그 자식이 함께 승계된다. 클릭 이력은 일기 100건과 별도로 유지한다.
CREATE TABLE activity_owner (
    owner_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    guest_id UUID UNIQUE REFERENCES guest_account ON DELETE CASCADE,
    member_id UUID UNIQUE REFERENCES member_account,
    CHECK (num_nonnulls(guest_id,member_id)=1),
    score BIGINT NOT NULL DEFAULT 0 CHECK (score >= 0),
    revision BIGINT NOT NULL DEFAULT 0 CHECK (revision >= 0)
);
CREATE TABLE activity_click (
    owner_id BIGINT NOT NULL REFERENCES activity_owner ON DELETE CASCADE,
    request_id UUID NOT NULL,
    revision BIGINT NOT NULL CHECK (revision > 0),
    reward SMALLINT NOT NULL CHECK (reward IN (1,2,5)),
    score BIGINT NOT NULL CHECK (score >= reward),
    PRIMARY KEY(owner_id, request_id),
    UNIQUE(owner_id, revision)
);
CREATE TABLE diary_entry (
    owner_id BIGINT NOT NULL,
    revision BIGINT NOT NULL,
    sentence TEXT NOT NULL,
    PRIMARY KEY (owner_id, revision),
    FOREIGN KEY (owner_id, revision) REFERENCES activity_click(owner_id,revision) ON DELETE CASCADE
);
-- 초기 데이터와 이후 새 게스트는 항상 하나의 소유권 행을 받는다.
INSERT INTO activity_owner(guest_id) SELECT guest_id FROM guest_account;
CREATE FUNCTION attach_activity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO activity_owner(guest_id) VALUES (NEW.guest_id);
    RETURN NEW;
END
$$;
CREATE TRIGGER new_guest_activity AFTER INSERT ON guest_account
FOR EACH ROW EXECUTE FUNCTION attach_activity();
CREATE INDEX activity_ranking ON activity_owner(score DESC, member_id) WHERE member_id IS NOT NULL;
