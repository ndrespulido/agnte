-- Where a person was, over time (architecture.md §13).
--
-- Days, not instants: "in Recife from the 18th" is a calendar fact and must
-- not move with the reader's time zone. `end_day` NULL means nobody has said
-- when it ended; it then lasts until the next stay starts, which is worked out
-- when read and never written here.
CREATE TABLE "verse"."stay" (
  "id" UUID NOT NULL,
  "owner_id" UUID NOT NULL,
  "place" TEXT NOT NULL,
  "start_day" DATE NOT NULL,
  "end_day" DATE,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 0,

  CONSTRAINT "stay_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "stay_place_check" CHECK (char_length("place") BETWEEN 1 AND 200),
  CONSTRAINT "stay_order_check" CHECK ("end_day" IS NULL OR "end_day" >= "start_day")
);

CREATE INDEX "stay_owner_id_start_day_id_idx"
  ON "verse"."stay" ("owner_id", "start_day", "id");
