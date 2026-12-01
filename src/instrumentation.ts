export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { startInventoryWatcher } = await import('@/lib/inventory/service');
    startInventoryWatcher();
  }
}
