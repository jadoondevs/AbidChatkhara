import { paisa } from '@pos/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createCategory, createItem } from '../catalog/service.js';
import { createUser } from '../identity/service.js';
import { createTestDb } from '../platform/db/test-helpers.js';
import {
  createIngredient,
  deleteIngredient,
  getRecipe,
  listIngredients,
  recipeCounts,
  recordStockReceipt,
  removeRecipeComponent,
  renameIngredient,
  setIngredientActive,
  setRecipeComponent,
  stockIntakeReport,
  stockOnHand,
} from './service.js';

/**
 * Inventory phase 1: the ingredient list and the recipe book. No stock is
 * moved yet — these tables just describe what the restaurant buys and how
 * much of each a dish uses, in grams.
 */
describe('inventory (ingredients + recipes)', () => {
  let ctx: ReturnType<typeof createTestDb>;

  afterEach(() => {
    ctx?.sqlite.close();
  });

  async function setup() {
    ctx = createTestDb();
    const admin = await createUser(ctx.db, { name: 'Admin', username: 'admin', password: '9999', role: 'admin' }, { actorId: null, terminalId: 'seed' });
    const actor = { actorId: admin.id, terminalId: 'till-1' };
    const category = await createCategory(ctx.db, { name: 'Biryani' }, actor);
    const biryani = await createItem(ctx.db, { categoryId: category.id, name: 'Chicken Biryani' }, actor);
    const chicken = await createIngredient(ctx.db, { name: 'Biryani chicken' }, actor);
    const rice = await createIngredient(ctx.db, { name: 'Rice' }, actor);
    return { admin, actor, biryani, chicken, rice };
  }

  describe('ingredients', () => {
    it('creates (grams by default), lists active-only, renames and retires', async () => {
      const { actor, chicken, rice } = await setup();
      expect((await listIngredients(ctx.db)).map((i) => i.name)).toEqual(['Biryani chicken', 'Rice']);
      expect((await listIngredients(ctx.db)).find((i) => i.id === chicken.id)?.unit).toBe('g');

      expect((await renameIngredient(ctx.db, chicken.id, 'Chicken (biryani cut)', actor)).name).toBe('Chicken (biryani cut)');

      await setIngredientActive(ctx.db, rice.id, false, actor);
      expect((await listIngredients(ctx.db)).map((i) => i.name)).toEqual(['Chicken (biryani cut)']);
      expect((await listIngredients(ctx.db, { includeInactive: true })).map((i) => i.name)).toEqual(['Chicken (biryani cut)', 'Rice']);
    });

    it('deletes an unused ingredient outright but retires one used in a recipe', async () => {
      const { actor, biryani, chicken, rice } = await setup();
      expect(await deleteIngredient(ctx.db, rice.id, actor)).toBe('deleted');
      expect((await listIngredients(ctx.db, { includeInactive: true })).some((i) => i.id === rice.id)).toBe(false);

      await setRecipeComponent(ctx.db, { itemId: biryani.id, ingredientId: chicken.id, grams: 250 }, actor);
      expect(await deleteIngredient(ctx.db, chicken.id, actor)).toBe('retired');
      expect((await listIngredients(ctx.db, { includeInactive: true })).find((i) => i.id === chicken.id)).toMatchObject({ active: false });
    });
  });

  describe('recipes', () => {
    it('adds, updates in place, and lists a dish recipe in grams', async () => {
      const { actor, biryani, chicken, rice } = await setup();
      await setRecipeComponent(ctx.db, { itemId: biryani.id, ingredientId: chicken.id, grams: 250 }, actor);
      await setRecipeComponent(ctx.db, { itemId: biryani.id, ingredientId: rice.id, grams: 180 }, actor);

      let recipe = await getRecipe(ctx.db, biryani.id);
      expect(recipe.map((c) => [c.ingredientName, c.grams])).toEqual([
        ['Biryani chicken', 250],
        ['Rice', 180],
      ]);

      // Setting the same pair again updates in place (no duplicate row).
      await setRecipeComponent(ctx.db, { itemId: biryani.id, ingredientId: chicken.id, grams: 300 }, actor);
      recipe = await getRecipe(ctx.db, biryani.id);
      expect(recipe).toHaveLength(2);
      expect(recipe.find((c) => c.ingredientId === chicken.id)?.grams).toBe(300);
    });

    it('removes a component, and reports recipe component counts', async () => {
      const { actor, biryani, chicken, rice } = await setup();
      await setRecipeComponent(ctx.db, { itemId: biryani.id, ingredientId: chicken.id, grams: 250 }, actor);
      await setRecipeComponent(ctx.db, { itemId: biryani.id, ingredientId: rice.id, grams: 180 }, actor);

      expect(await recipeCounts(ctx.db)).toEqual([{ itemId: biryani.id, componentCount: 2 }]);

      const after = await removeRecipeComponent(ctx.db, { itemId: biryani.id, ingredientId: rice.id }, actor);
      expect(after.map((c) => c.ingredientName)).toEqual(['Biryani chicken']);
      await expect(removeRecipeComponent(ctx.db, { itemId: biryani.id, ingredientId: rice.id }, actor)).rejects.toThrow(/not in this recipe/);
    });

    it('refuses zero/negative grams, an unknown item or ingredient, and an inactive ingredient', async () => {
      const { actor, biryani, chicken, rice } = await setup();
      await expect(setRecipeComponent(ctx.db, { itemId: biryani.id, ingredientId: chicken.id, grams: 0 }, actor)).rejects.toThrow(/greater than zero/);
      await expect(setRecipeComponent(ctx.db, { itemId: 9999, ingredientId: chicken.id, grams: 100 }, actor)).rejects.toThrow(/item 9999 not found/);
      await expect(setRecipeComponent(ctx.db, { itemId: biryani.id, ingredientId: 9999, grams: 100 }, actor)).rejects.toThrow(/ingredient 9999 not found/);

      await setIngredientActive(ctx.db, rice.id, false, actor);
      await expect(setRecipeComponent(ctx.db, { itemId: biryani.id, ingredientId: rice.id, grams: 100 }, actor)).rejects.toThrow(/no longer active/);
    });

    it('keeps a retired ingredient visible in a recipe, flagged inactive', async () => {
      const { actor, biryani, chicken } = await setup();
      await setRecipeComponent(ctx.db, { itemId: biryani.id, ingredientId: chicken.id, grams: 250 }, actor);
      await deleteIngredient(ctx.db, chicken.id, actor); // retired (in use)

      const recipe = await getRecipe(ctx.db, biryani.id);
      expect(recipe).toHaveLength(1);
      expect(recipe[0]).toMatchObject({ ingredientId: chicken.id, grams: 250, ingredientActive: false });
    });
  });

  describe('stock receipts (inventory-side intake with cost)', () => {
    it('raises stock and records per-ingredient cost when stock is received', async () => {
      const { actor, chicken, rice } = await setup();
      await recordStockReceipt(ctx.db, { ingredientId: chicken.id, grams: 15000, costMinor: paisa(18000_00) }, actor);
      await recordStockReceipt(ctx.db, { ingredientId: rice.id, grams: 40000, costMinor: paisa(7000_00) }, actor);

      // Stock on hand reflects the intake.
      const onHand = await stockOnHand(ctx.db);
      expect(onHand.find((s) => s.ingredientId === chicken.id)?.grams).toBe(15000);
      expect(onHand.find((s) => s.ingredientId === rice.id)?.grams).toBe(40000);

      // The "what came in" report splits grams and money by ingredient.
      const intake = await stockIntakeReport(ctx.db, {});
      expect(intake.totalCostMinor).toBe(25000_00);
      expect(intake.byIngredient.map((l) => [l.ingredientName, l.grams, l.costMinor])).toEqual([
        ['Biryani chicken', 15000, 18000_00],
        ['Rice', 40000, 7000_00],
      ]);
    });

    it('rejects receiving a retired ingredient, and records nothing', async () => {
      const { actor, rice } = await setup();
      await setIngredientActive(ctx.db, rice.id, false, actor);
      await expect(recordStockReceipt(ctx.db, { ingredientId: rice.id, grams: 100, costMinor: paisa(0) }, actor)).rejects.toThrow(/no longer active/);
      expect((await stockOnHand(ctx.db)).every((s) => s.grams === 0)).toBe(true);
    });

    it('rejects a non-positive quantity or a negative cost', async () => {
      const { actor, chicken } = await setup();
      await expect(recordStockReceipt(ctx.db, { ingredientId: chicken.id, grams: 0, costMinor: paisa(0) }, actor)).rejects.toThrow(/more than zero/);
      await expect(recordStockReceipt(ctx.db, { ingredientId: chicken.id, grams: 100, costMinor: paisa(-1) }, actor)).rejects.toThrow(/negative/);
    });
  });
});
