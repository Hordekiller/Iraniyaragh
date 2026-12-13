-- Forward-only native Android customer auth: keyed app-instance binding on OTP
-- challenges and sessions. Existing browser/staff rows remain NULL and keep their
-- cookie+CSRF behavior. No plaintext instance identifier is persisted.
ALTER TABLE "Session"
    ADD COLUMN "nativeInstanceIdHash" VARCHAR(255);

ALTER TABLE "OtpCode"
    ADD COLUMN "nativeInstanceIdHash" VARCHAR(255);

ALTER TABLE "Session"
    ADD CONSTRAINT "Session_native_instance_hash_check"
        CHECK (
            "nativeInstanceIdHash" IS NULL
            OR "nativeInstanceIdHash" ~ '^v[1-9][0-9]*:[A-Za-z0-9_-]{43}$'
        );

ALTER TABLE "OtpCode"
    ADD CONSTRAINT "OtpCode_native_instance_hash_check"
        CHECK (
            "nativeInstanceIdHash" IS NULL
            OR "nativeInstanceIdHash" ~ '^v[1-9][0-9]*:[A-Za-z0-9_-]{43}$'
        );
