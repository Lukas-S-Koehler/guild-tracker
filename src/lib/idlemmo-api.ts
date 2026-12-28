const IDLEMMO_BASE_URL = 'https://api.idle-mmo.com';

export interface ActivityEventCharacter {
  hashed_id: string;
  name: string;
  avatar_url: string | null;
}

export interface ActivityEventItem {
  hashed_id: string;
  name: string;
  image_url: string | null;
  quality: string;
}

export interface ActivityEventGuildItem {
  id: number;
  key: string;
  name: string;
  image_url: string | null;
}

export interface ActivityEvent {
  id: number;
  type: string;
  character: ActivityEventCharacter | null;
  text: string;
  value: number | null;
  item: ActivityEventItem | null;
  guild_item: ActivityEventGuildItem | null;
  created_at: string;
  created_ago: string;
}

interface GuildActivityResponse {
  guild: { id: number; name: string };
  activity: ActivityEvent[];
  pagination: { current_page: number; has_more: boolean; next_page: number | null };
  endpoint_updates_at: string;
}

interface SearchItem {
  hashed_id: string;
  name: string;
  vendor_price: number;
}

export interface ItemPrice { price: number; itemId: string | null; source: 'sales' | 'history' | 'vendor' | 'none' }

export interface ItemSearchHit {
  hashed_id: string;
  name: string;
  description?: string | null;
  image_url?: string | null;
  type?: string | null;
  quality?: string | null;
  vendor_price?: number | null;
}

export interface ItemSearchPage {
  items?: ItemSearchHit[];
  pagination?: { current_page?: number; last_page?: number; per_page?: number; total?: number };
}

export interface ItemInspect extends ItemSearchHit {
  is_tradeable?: boolean;
  max_tier?: number | null;
  stats?: Record<string, number> | null;
  tier_modifiers?: Record<string, number> | null;
  /** Equip requirements, e.g. { combat: 96, strength: 80 } (bows: dexterity, armour/shields: defence). */
  requirements?: Record<string, number> | null;
  /** Items consumed per tier upgrade, e.g. 10 Weapon Upgrade Stone + 1 Dragon Soulstone. */
  upgrade_requirements?: Array<{ hashed_item_id: string; item_name: string; quantity: number }> | null;
  /** Pet eggs: the pet that hatches (name + in-game pet image). */
  pet?: { id: number; hashed_id: string; name: string; image_url: string | null } | null;
  effects?: Array<{ attribute: string; target: string; value: number; value_type: string }> | null;
  chest_drops?: Array<{ hashed_item_id: string; item_name: string; quantity: number; chance: number | null }> | null;
  where_to_find?: unknown;
  recipe?: {
    skill: string;
    level_required: number;
    max_uses: number | null;
    materials: Array<{ quantity: number; item_name: string; hashed_item_id: string }>;
    result: { item_name: string; hashed_item_id: string };
  } | null;
}

interface MarketSale {
  price_per_item: number;
  quantity: number;
  tier: number;
  sold_at: string;
}

interface HistoryData {
  date: string;
  average_price: number;
  total_sold: number;
}

interface MarketHistoryResponse {
  latest_sold?: MarketSale[];
  history_data?: HistoryData[];
}

function weightedMedian(samples: Array<{ price: number; weight: number }>): number {
  if (samples.length === 0) return 0;
  const sorted = [...samples].sort((a, b) => a.price - b.price);
  const total = sorted.reduce((s, x) => s + x.weight, 0);
  if (total <= 0) return sorted[Math.floor(sorted.length / 2)].price;
  const half = total / 2;
  let acc = 0;
  for (const s of sorted) {
    acc += s.weight;
    if (acc >= half) return s.price;
  }
  return sorted[sorted.length - 1].price;
}

interface AltCharacterResponse {
  characters: Array<{
    id: number;
    hashed_id: string;
    name: string;
    class: string;
    total_level: number;
    created_at: string;
  }>;
  endpoint_updates_at: string;
}

export interface GuildMember {
  hashed_id: string;
  name: string;
  rank?: string;
  total_level?: number;
  joined_at?: string;
}

interface GuildMembersResponse {
  members: GuildMember[];
  pagination?: { current_page: number; has_more: boolean; next_page: number | null };
}

export interface GuildHallRequirement {
  item: { id: number; name: string; image_url: string | null };
  quantity: { needed: number; current: number | null };
}

export interface GuildHallBlueprint {
  id: number;
  key: string;
  name: string;
  type: string;
  level_needed: number | null;
  is_available: boolean;
  image_url: string | null;
  description: string;
  cost: number;
  length: { raw: number; readable: string };
  requirements: GuildHallRequirement[];
  is_replacement: boolean;
  replaces_blueprint_id: number | null;
  benefits: string[];
}

export interface GuildHallUpgrade {
  id: number;
  status: { key: string; readable: string };
  ends_at: string | null;
  ends_in: number | null;
  repair: {
    condition_percentage: string;
    can_repair: boolean;
    blueprint: GuildHallBlueprint;
  } | null;
  available_upgrade: GuildHallBlueprint | null;
  blueprint: GuildHallBlueprint;
}

export interface GuildHallResponse {
  guild_hall: {
    id: number | null;
    name: string;
    location: { id: number | null; name: string | null };
    slots: { total: number | null; free: number | null; occupied: number | null; remaining: number };
    upgrades: GuildHallUpgrade[];
    blueprints: GuildHallBlueprint[];
  };
  endpoint_updates_at: string;
}

export interface IdleMMODungeon {
  id: number;
  name: string;
  level_required: number;
  difficulty?: string;
  length?: number;
  cost: number;
  shards: number;
  location?: { id: number; name: string } | null;
}

export class IdleMMOApi {
  private apiKey: string;

  constructor(apiKey: string) {
    this.apiKey = apiKey;
  }

  private async fetch<T>(url: string, retries = 3): Promise<T> {
    const res = await fetch(url, {
      headers: {
        'Authorization': `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
        'User-Agent': 'GuildTracker/1.0',
      },
      cache: 'no-store',
    });

    if (res.status === 429 && retries > 0) {
      const retryAfter = parseInt(res.headers.get('retry-after') || '5', 10);
      await new Promise(resolve => setTimeout(resolve, retryAfter * 1000));
      return this.fetch<T>(url, retries - 1);
    }

    if (!res.ok) {
      throw new Error(`API Error: ${res.status} ${res.statusText}`);
    }

    return res.json();
  }

  /** All dungeons with entry cost (gold) and shard reward. */
  async getDungeons(): Promise<IdleMMODungeon[]> {
    const data = await this.fetch<{ dungeons: IdleMMODungeon[] }>(`${IDLEMMO_BASE_URL}/v1/combat/dungeons/list`);
    return data.dungeons ?? [];
  }

  /**
   * Market price: weighted median of recent sales, else the latest history average, else the vendor price.
   * `source` says which: a vendor fallback can be far below the real value of rare items (e.g. mythic bows).
   * `exact`: only accept an item whose name matches exactly (no fallback to the first search hit).
   */
  async getItemPrice(itemName: string, opts: { exact?: boolean } = {}): Promise<ItemPrice> {
    try {
      const searchUrl = `${IDLEMMO_BASE_URL}/v1/item/search?query=${encodeURIComponent(itemName)}`;
      const searchData = await this.fetch<{ items: SearchItem[] }>(searchUrl);

      if (!searchData.items || searchData.items.length === 0) {
        return { price: 0, itemId: null, source: 'none' };
      }

      // Prioritize exact match (case-insensitive)
      let item = searchData.items.find(
        i => i.name.toLowerCase() === itemName.toLowerCase()
      );
      if (!item) {
        if (opts.exact) return { price: 0, itemId: null, source: 'none' };
        item = searchData.items[0];
      }

      return await this.getItemPriceById(item.hashed_id, item.vendor_price || 0);
    } catch (error) {
      console.error(`Error fetching price for "${itemName}":`, error);
      return { price: 0, itemId: null, source: 'none' };
    }
  }

  /** Market price by hashed item id (one call; use when the id is known, e.g. from the item catalog). */
  async getItemPriceById(hashedId: string, vendorPrice = 0): Promise<ItemPrice> {
    try {
      const marketUrl = `${IDLEMMO_BASE_URL}/v1/item/${hashedId}/market-history?tier=0&type=orders`;
      const marketData = await this.fetch<MarketHistoryResponse>(marketUrl);

      let price = vendorPrice;
      let source: ItemPrice['source'] = vendorPrice > 0 ? 'vendor' : 'none';

      const sales = marketData.latest_sold ?? [];

      if (sales.length > 0) {
        const samples = sales.map(s => ({
          price: s.price_per_item,
          weight: Math.max(1, s.quantity ?? 1),
        }));
        price = weightedMedian(samples);
        source = 'sales';
      } else if (marketData.history_data && marketData.history_data.length > 0) {
        const latestData = marketData.history_data[marketData.history_data.length - 1];
        price = latestData.average_price || vendorPrice;
        if (latestData.average_price) source = 'history';
      }

      return { price, itemId: hashedId, source };
    } catch (error) {
      console.error(`Error fetching price for item ${hashedId}:`, error);
      return { price: 0, itemId: hashedId, source: 'none' };
    }
  }

  /** One page of item search. Raw response: pagination shape isn't documented to us, so callers read it defensively. */
  async searchItems(query: string, page = 1): Promise<ItemSearchPage> {
    const qs = new URLSearchParams({ query, page: String(page) });
    return this.fetch<ItemSearchPage>(`${IDLEMMO_BASE_URL}/v1/item/search?${qs}`);
  }

  /** Full item details (is_tradeable, max_tier, stats, effects, recipe, …). */
  async inspectItem(hashedId: string): Promise<ItemInspect | null> {
    const data = await this.fetch<{ item?: ItemInspect }>(`${IDLEMMO_BASE_URL}/v1/item/${hashedId}/inspect`);
    return data.item ?? null;
  }

  async getItemPrices(itemNames: string[]): Promise<Record<string, number>> {
    const prices: Record<string, number> = {};

    for (const itemName of itemNames) {
      const { price } = await this.getItemPrice(itemName);
      prices[itemName] = price;
      await new Promise(resolve => setTimeout(resolve, 100));
    }

    return prices;
  }

  async getGuildActivity(guildId: string, page = 1): Promise<GuildActivityResponse> {
    const url = `${IDLEMMO_BASE_URL}/v1/guild/${guildId}/activity?page=${page}`;
    return this.fetch<GuildActivityResponse>(url);
  }

  async getCharacterAlts(hashedCharId: string): Promise<AltCharacterResponse['characters']> {
    const url = `${IDLEMMO_BASE_URL}/v1/character/${hashedCharId}/characters`;
    const data = await this.fetch<AltCharacterResponse>(url);
    return data.characters ?? [];
  }

  /**
   * The character's own class. Not from /characters: that endpoint lists the account's OTHER
   * characters and never the one asked about, so reading it gave an alt's class.
   */
  async getCharacterClass(hashedCharId: string): Promise<string | null> {
    const info = await this.getCharacterInformation(hashedCharId);
    return info?.class ?? null;
  }

  async getGuildMembers(guildId: string, page = 1): Promise<GuildMembersResponse> {
    const url = `${IDLEMMO_BASE_URL}/v1/guild/${guildId}/members?page=${page}`;
    return this.fetch<GuildMembersResponse>(url);
  }

  async getAllGuildMembers(guildId: string): Promise<GuildMember[]> {
    const all: GuildMember[] = [];
    let page = 1;
    while (true) {
      try {
        const res = await this.getGuildMembers(guildId, page);
        const members = res.members ?? [];
        all.push(...members);
        if (!res.pagination?.has_more || members.length === 0) break;
        page++;
        await new Promise(r => setTimeout(r, 500));
      } catch {
        break;
      }
    }
    return all;
  }

  // Builds name→hashed_id map by fetching all activity pages for a guild
  async buildHashedIdMapFromActivity(guildId: string, maxPages = 50): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    for (let page = 1; page <= maxPages; page++) {
      try {
        const res = await this.getGuildActivity(guildId, page);
        for (const e of res.activity ?? []) {
          if (e.character?.name && e.character?.hashed_id) {
            map.set(e.character.name.toLowerCase(), e.character.hashed_id);
          }
        }
        if (!res.pagination?.has_more) break;
        await new Promise(r => setTimeout(r, 500));
      } catch {
        break;
      }
    }
    return map;
  }

  async getAllGuildActivitySince(guildId: string, sinceDate: Date): Promise<ActivityEvent[]> {
    const allEvents: ActivityEvent[] = [];
    let page = 1;

    while (true) {
      const response = await this.getGuildActivity(guildId, page);
      const events = response.activity;

      if (!events || events.length === 0) break;

      let reachedCutoff = false;
      for (const event of events) {
        const eventDate = new Date(event.created_at);
        if (eventDate < sinceDate) {
          reachedCutoff = true;
          break;
        }
        allEvents.push(event);
      }

      if (reachedCutoff || !response.pagination.has_more) break;

      page++;
      // 3.1s between pages keeps under 20 req/min rate limit
      await new Promise(resolve => setTimeout(resolve, 3100));
    }

    return allEvents;
  }

  async getGuildHall(guildId: string): Promise<GuildHallResponse> {
    return this.fetch<GuildHallResponse>(`${IDLEMMO_BASE_URL}/v1/guild/${guildId}/hall`);
  }

  async getConquestView(seasonNumber?: number): Promise<ConquestViewResponse> {
    const qs = seasonNumber ? `?season_number=${seasonNumber}` : '';
    return this.fetch<ConquestViewResponse>(
      `${IDLEMMO_BASE_URL}/v1/guild/conquest/view${qs}`
    );
  }

  async inspectConquestZone(
    zoneId: number,
    seasonNumber?: number,
  ): Promise<ConquestZoneInspectResponse> {
    const qs = seasonNumber ? `?season_number=${seasonNumber}` : '';
    return this.fetch<ConquestZoneInspectResponse>(
      `${IDLEMMO_BASE_URL}/v1/guild/conquest/zone/${zoneId}/inspect${qs}`
    );
  }

  async getEnergizingPool(guildId: string): Promise<EnergizingPoolResponse> {
    return this.fetch<EnergizingPoolResponse>(
      `${IDLEMMO_BASE_URL}/v1/guild/${guildId}/energizing-pool/information`
    );
  }

  async getWorldLocations(): Promise<WorldLocationsResponse> {
    return this.fetch<WorldLocationsResponse>(`${IDLEMMO_BASE_URL}/v1/world/locations/list`);
  }

  async getEnemiesList(): Promise<EnemiesListResponse> {
    return this.fetch<EnemiesListResponse>(`${IDLEMMO_BASE_URL}/v1/combat/enemies/list`);
  }

  /** Public: stat levels, class, equipped pet (species name, level, evolution), location. */
  async getCharacterInformation(hashedCharId: string): Promise<CharacterInformation> {
    const data = await this.fetch<{ character: CharacterInformation }>(
      `${IDLEMMO_BASE_URL}/v1/character/${hashedCharId}/information`
    );
    return data.character;
  }

  /** Public: active effects incl. per-enemy slayer_rank damage %. No gear combat stats. */
  async getCharacterEffects(hashedCharId: string): Promise<CharacterEffect[]> {
    const data = await this.fetch<{ effects: CharacterEffect[] }>(
      `${IDLEMMO_BASE_URL}/v1/character/${hashedCharId}/effects`
    );
    return data.effects ?? [];
  }

  /** Owner-only: returns [] unless the API key belongs to the character's account. */
  async getCharacterPets(hashedCharId: string): Promise<CharacterPet[]> {
    const data = await this.fetch<{ pets: CharacterPet[] }>(
      `${IDLEMMO_BASE_URL}/v1/character/${hashedCharId}/pets`
    );
    return data.pets ?? [];
  }
}

export interface CharacterInformation {
  id: number;
  hashed_id: string;
  name: string;
  class: string | null;
  image_url: string | null;
  skills: Record<string, { experience: number; level: number }>;
  stats: Record<string, { experience: number; level: number }>;
  total_level: number;
  location: { id: number; name: string } | null;
  equipped_pet: {
    id: number;
    pet_id: number;
    name: string;
    custom_name: string | null;
    image_url: string | null;
    level: number;
    quality: string;
    evolution?: { state: number; max: number };
  } | null;
  guild: { id: number; tag: string; position: string } | null;
}

export interface CharacterEffect {
  source: string;
  target: string;
  attribute: string;
  value: number;
  value_type: string;
  location_id: number | null;
  enemy_id: number | null;
  expire_at: string | null;
}

export interface CharacterPet {
  id: number;
  pet_id: number;
  name: string;
  custom_name: string | null;
  image_url: string | null;
  level: number;
  quality: string;
  equipped: boolean;
  evolution?: { state: number; max: number };
}

export interface EnemyLootDrop {
  hashed_item_id: string;
  name: string;
  image_url: string | null;
  quality: string;
  quantity: number;
  chance: number;
}

export interface CombatEnemyEntry {
  id: number;
  name: string;
  image_url: string | null;
  level: number;
  experience: number;
  health: number;
  chance_of_loot: number;
  location: { id: number; name: string };
  loot: EnemyLootDrop[];
}

export interface WorldWeather {
  key: string;
  icon: string;
  name: string;
  window: string;
  starts_at: string;
  starts_at_time: string;
  ends_at: string;
  buffs: string[];
}

export interface WorldLocation {
  id: number;
  name: string;
  key: string;
  description: string | null;
  image_url: string | null;
  x: number;
  y: number;
  forecast: Array<{ day_name: string; date: string; weathers: WorldWeather[] }>;
}

export interface WorldLocationsResponse {
  locations: WorldLocation[];
  endpoint_updates_at: string;
}

export interface EnemiesListResponse {
  enemies: CombatEnemyEntry[];
  endpoint_updates_at: string;
}

// ============================================================================
// Conquest API
// ============================================================================

export interface ConquestGuildRef {
  id: number;
  name: string;
  tag: string | null;
  icon_url: string | null;
  background_url?: string | null;
}

export interface ConquestActiveAssault {
  guild: ConquestGuildRef;
  kills: number;
  experience: number;
  starts_at: string;
  ends_at: string;
}

export interface ConquestGuildEntry {
  id: number;
  position: number;
  kills: string | number;
  experience: string | number;
  contributions: ConquestContribution[] | null;
  guild: ConquestGuildRef;
}

export interface ConquestContribution {
  id: number;
  guild_conquest_progress_id: number;
  character: {
    id: number;
    hashed_id: string;
    name: string;
    total_level: number;
    image_url: string | null;
    background_url: string | null;
  };
  kills: number | string;
  experience: number | string;
}

export interface ConquestZone {
  location: { id: number; key: string; name: string; image_url: string | null };
  contributions?: ConquestContribution[] | null;
  status: string;
  colour: string | null;
  kills: number;
  experience: number;
  guilds_count: number;
  active_assaults: ConquestActiveAssault[];
  guilds: ConquestGuildEntry[];
}

export interface ConquestViewResponse {
  zones: Record<string, ConquestZone>;
  endpoint_updates_at: string;
}

export interface ConquestZoneInspectResponse {
  zone: ConquestZone;
  endpoint_updates_at: string;
}

export interface EnergizingPoolResponse {
  guild: { id: number; name: string };
  energizing_pool: {
    id: number | null;
    status: 'DORMANT' | 'ACTIVE_BUT_NOT_APPLIED' | 'ACTIVE_AND_APPLIED';
    ends_at: string | null;
    effects: string[];
  };
  endpoint_updates_at: string;
}
