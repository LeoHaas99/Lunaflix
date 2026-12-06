import {DatabaseSync} from 'node:sqlite';
import {Backups} from './backup.mjs';
import fs from 'node:fs';
const config=JSON.parse(fs.readFileSync(new URL('./install-settings.json',import.meta.url),'utf8'));
const db=new DatabaseSync(config.dataDirectory+'/library.sqlite');
const job=new Backups(db,config.dataDirectory,config.backupDirectory);await job.init();job.start();await job.ready;db.close();
if(job.status().error){console.error(job.status().error);process.exitCode=1;}else console.log('Initial OneDrive backup saved locally. OneDrive will sync it.');
