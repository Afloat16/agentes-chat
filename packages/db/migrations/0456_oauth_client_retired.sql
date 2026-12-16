DROP INDEX "oauth_clients_org_issuer";--> statement-breakpoint
ALTER TABLE "oauth_clients" ADD COLUMN "retired_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "oauth_clients_org_issuer" ON "oauth_clients" USING btree ("org_id","issuer") WHERE "oauth_clients"."retired_at" is null;