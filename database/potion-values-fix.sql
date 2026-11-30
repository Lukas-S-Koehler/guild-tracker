-- XP potion values from the in-game item list (user paste, 2026-11-30).
-- xp_value = Battle XP % (battle_xp) or Combat XP % (combat_xp).
-- efficiency_value = HUNT efficiency on Battle XP potions, DUNGEON efficiency on Combat XP potions.
-- Only the same kind clashes (app rule since 2026-11-30): Strike Essence + Wraithbane stack.

UPDATE xp_potions SET xp_value = 90, effect_value = 90, efficiency_value = 0, duration_minutes = 60, updated_at = NOW()
WHERE name = 'Potion of the Gods';

UPDATE xp_potions SET xp_value = 21, effect_value = 21, efficiency_value = 10, duration_minutes = 90, updated_at = NOW()
WHERE name = 'Dragonblood Tonic';

UPDATE xp_potions SET xp_value = 17, effect_value = 17, efficiency_value = 8, duration_minutes = 60, updated_at = NOW()
WHERE name = 'Strike Essence';

UPDATE xp_potions SET xp_value = 14, effect_value = 14, efficiency_value = 6, duration_minutes = 45, updated_at = NOW()
WHERE name = 'Vortex Brew';

UPDATE xp_potions SET xp_value = 10, effect_value = 10, efficiency_value = 4, duration_minutes = 30, quality = 'STANDARD', updated_at = NOW()
WHERE name = 'Battle Potion';

UPDATE xp_potions SET xp_value = 20, effect_value = 20, efficiency_value = 20, duration_minutes = 100, updated_at = NOW()
WHERE name = 'Wraithbane Essence';

UPDATE xp_potions SET xp_value = 12, effect_value = 12, efficiency_value = 10, duration_minutes = 50, updated_at = NOW()
WHERE name = 'Dungeon Master''s Tonic';

UPDATE xp_potions SET xp_value = 7, effect_value = 7, efficiency_value = 5, duration_minutes = 30, quality = 'STANDARD', updated_at = NOW()
WHERE name = 'Dungeon Potion';

UPDATE xp_potions SET xp_value = 50, effect_value = 50, duration_minutes = 60, updated_at = NOW()
WHERE name = 'Sun''s Light'; -- +100% Dungeoneering, +50% Combat XP (user)

-- Preset rename: Mid → Recommended (id stays 'mid', code keys on it).
UPDATE assault_potion_presets SET label = 'Recommended', updated_at = NOW() WHERE id = 'mid';

-- Preset tiers (user-approved 2026-11-30). XP potions matter most; Thunderfury is the default stat potion.
-- Old Gold (Phoenix Ashes) dropped; old Silver content becomes Gold; new Silver in between.
UPDATE assault_potion_presets SET combat_potion_ids = ARRAY[5, 7]::INT[], xp_potion_ids = ARRAY[204, 105]::INT[], assault_tier = 0,
  description = 'Cheapest path: Strike Essence + Dungeon Potion, Bladeburst + Bulwark. Swap in POTG when you have one.', updated_at = NOW()
WHERE id = 'free';
UPDATE assault_potion_presets SET combat_potion_ids = ARRAY[11]::INT[], xp_potion_ids = ARRAY[202, 104]::INT[], assault_tier = 1,
  description = 'Thunderfury + Vortex Brew (14% Battle XP) + Dungeon Master''s Tonic (12% Combat XP).', updated_at = NOW()
WHERE id = 'budget';
UPDATE assault_potion_presets SET combat_potion_ids = ARRAY[11]::INT[], xp_potion_ids = ARRAY[204, 103]::INT[], assault_tier = 2,
  description = 'Thunderfury + Strike Essence (17% Battle XP) + Wraithbane (20% Combat XP).', updated_at = NOW()
WHERE id = 'silver';
UPDATE assault_potion_presets SET combat_potion_ids = ARRAY[11]::INT[], xp_potion_ids = ARRAY[201, 103]::INT[], assault_tier = 3,
  description = 'Thunderfury + Dragonblood Tonic (21% Battle XP) + Wraithbane (20% Combat XP).', updated_at = NOW()
WHERE id = 'gold';
UPDATE assault_potion_presets SET combat_potion_ids = ARRAY[11]::INT[], xp_potion_ids = ARRAY[200, 103]::INT[], assault_tier = 4,
  description = 'POTG (90% Battle XP) + Wraithbane (20% Combat XP) + Thunderfury. The big jump is POTG.', updated_at = NOW()
WHERE id = 'mid';
UPDATE assault_potion_presets SET combat_potion_ids = ARRAY[11]::INT[], xp_potion_ids = ARRAY[200, 101]::INT[], assault_tier = 5,
  description = 'POTG + Sun''s Light (50% Combat XP) + Thunderfury. Swap in Dragon''s Essence only if it changes your hits.', updated_at = NOW()
WHERE id = 'whale';

SELECT id, label, assault_tier, combat_potion_ids, xp_potion_ids FROM assault_potion_presets ORDER BY sort_order;

SELECT id, name, category, xp_value, efficiency_value, duration_minutes, quality FROM xp_potions ORDER BY category, xp_value DESC;
