// Try-on provider boundary. The Clothsy AI key lives only on the server
// (CLOTHSY_API_KEY). Until the key arrives, the mock provider is used so the
// rest of the app (wardrobe, outfit picking, comparison view) can be built.
//
// Clothsy AI API (https://clothsyai.fabricvton.com/docs/api):
//   Base https://api.clothsyai.fabricvton.com/api/v1
//   POST /images, POST /tryons, POST /tryons/sync, GET /tryons/{id}
//   consent: true is required; 1 try-on = 1 credit, failures are refunded.

export type GarmentSlot = "top" | "bottom";

export interface TryOnRequest {
  personImageUrl: string;
  garmentImageUrl: string;
  slot: GarmentSlot;
  consent: true;
}

export interface TryOnResult {
  id: string;
  status: "succeeded" | "failed";
  imageUrl?: string;
  latencyMs: number;
  provider: "mock" | "clothsy";
  aiContentLabel: string;
}

export interface TryOnProvider {
  tryOn(req: TryOnRequest): Promise<TryOnResult>;
}

const AI_LABEL = "AI-generated try-on preview";

export const mockProvider: TryOnProvider = {
  async tryOn(req) {
    const started = Date.now();
    await new Promise((r) => setTimeout(r, 300));
    return {
      id: `mock_${started.toString(36)}`,
      status: "succeeded",
      // The mock returns the person photo unchanged; the UI overlays the garment.
      imageUrl: req.personImageUrl,
      latencyMs: Date.now() - started,
      provider: "mock",
      aiContentLabel: AI_LABEL,
    };
  },
};

export function getProvider(): TryOnProvider {
  // The real Clothsy provider is added once the API key is issued.
  return mockProvider;
}

// Top and bottom are rendered in two passes: the output of the first pass is
// the person image for the second.
export async function tryOnOutfit(
  provider: TryOnProvider,
  personImageUrl: string,
  top: string,
  bottom: string,
): Promise<TryOnResult[]> {
  const first = await provider.tryOn({
    personImageUrl,
    garmentImageUrl: top,
    slot: "top",
    consent: true,
  });
  if (first.status !== "succeeded" || !first.imageUrl) return [first];
  const second = await provider.tryOn({
    personImageUrl: first.imageUrl,
    garmentImageUrl: bottom,
    slot: "bottom",
    consent: true,
  });
  return [first, second];
}
