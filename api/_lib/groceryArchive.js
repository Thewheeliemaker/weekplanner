// Archive of cleared shopping-list items, kept in one settings row (newest first):
//   grocery_archive = [{ id, naam, at }]   at = ISO time at which the item was cleared
const ARCHIVE_ID = 'grocery_archive'
const MAX_ITEMS = 500

async function changeArchive(supabase, change) {
  const { data, error } = await supabase.from('settings').select('value').eq('id', ARCHIVE_ID).maybeSingle()
  if (error) throw new Error(error.message) // never overwrite an archive we could not read
  const current = Array.isArray(data?.value) ? data.value : []
  const value = change(current).slice(0, MAX_ITEMS)
  const { error: e2 } = await supabase.from('settings').upsert({ id: ARCHIVE_ID, value }, { onConflict: 'id' })
  if (e2) throw new Error(e2.message)
}

export async function archiveGroceries(supabase, rows, at = new Date().toISOString()) {
  if (!rows || rows.length === 0) return
  await changeArchive(supabase, list => rows.map(r => ({ id: r.id, naam: r.naam, at })).concat(list))
}

// Undo of a clear: the rows are back on the list, so take them out of the archive again
export async function unarchiveGroceries(supabase, rows) {
  const ids = new Set((rows || []).map(r => r.id))
  if (ids.size === 0) return
  await changeArchive(supabase, list => list.filter(x => !ids.has(x.id)))
}
