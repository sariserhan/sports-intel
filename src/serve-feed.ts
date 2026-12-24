import { feedServer } from "./feed.js";

feedServer(process.env.SPORTS_INTEL_FEED_TOKEN ?? "").listen(Number(process.env.PORT ?? 4311), "127.0.0.1");
