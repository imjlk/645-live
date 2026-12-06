import { getMcpServerCard } from "$lib/agent/content";
import type { RequestHandler } from "./$types";

export const GET: RequestHandler = async () => {
	return Response.json(getMcpServerCard(), {
		headers: {
			"cache-control":
				"public, max-age=300, s-maxage=900, stale-while-revalidate=1800",
		},
	});
};
