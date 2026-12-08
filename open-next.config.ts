// OpenNext adapter config for Cloudflare Workers. ClosetCast has no ISR pages,
// so no incremental cache bucket is needed.
import { defineCloudflareConfig } from "@opennextjs/cloudflare";

export default defineCloudflareConfig({});
