// Viewer choices belong to the library database, independent of the TMDB caches.
export class HiddenCollectionTitles {
 constructor(db){
  db.exec(`CREATE TABLE IF NOT EXISTS hidden_collection_titles (
   profile_id TEXT NOT NULL, collection_id TEXT NOT NULL, media TEXT NOT NULL CHECK(media IN ('movie','tv')),
   tmdb_id INTEGER NOT NULL CHECK(tmdb_id>0), PRIMARY KEY(profile_id,collection_id,media,tmdb_id)
  ) WITHOUT ROWID`);
  this.list=db.prepare('SELECT collection_id AS collectionId,media,tmdb_id AS id FROM hidden_collection_titles WHERE profile_id=?');
  this.shelf=db.prepare('SELECT media,tmdb_id AS id FROM hidden_collection_titles WHERE profile_id=? AND collection_id=?');
  this.hide=db.prepare('INSERT OR IGNORE INTO hidden_collection_titles VALUES (?,?,?,?)');
  this.unhide=db.prepare('DELETE FROM hidden_collection_titles WHERE profile_id=? AND collection_id=? AND media=? AND tmdb_id=?');
  this.remove=db.prepare('DELETE FROM hidden_collection_titles WHERE collection_id=?');
 }
 forProfile(profile){
  const result=Object.create(null);
  for(const {collectionId,media,id} of this.list.all(profile))(result[collectionId]??=[]).push(media+':'+id);
  return result;
 }
 exclusions(profile,collection){
  const result={movie:new Set(),tv:new Set()};
  for(const {media,id} of this.shelf.all(profile,collection))result[media].add(id);
  return result;
 }
 set(profile,collection,media,id,hidden){
  if(!['movie','tv'].includes(media)||!Number.isSafeInteger(id)||id<=0||typeof hidden!=='boolean')throw new TypeError('Choose a valid movie or TV show and hide action.');
  (hidden?this.hide:this.unhide).run(profile,collection,media,id);
 }
 removeCollection(id){this.remove.run(id);}
}
