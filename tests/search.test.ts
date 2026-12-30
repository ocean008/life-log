import {test} from 'node:test';
import assert from 'node:assert/strict';
import {exactSearch,searchIdentity,searchableText} from '../lib/search';
import type {Entry} from '../lib/types';
const workout:Entry={id:'workout',date:'2025-01-13',kind:'workout',text:'Gym training'};
const meal:Entry={id:'meal',date:workout.date,kind:'meal',text:'Chicken rice',source:{file:'secret-file',sheet:'secret-sheet',row:1,cells:['secret-cell']}};
test('Entries require all words; Days combine only entries passing filters',()=>{
 assert.equal(exactSearch([workout,meal],'gym chicken').length,0);
 assert.deepEqual(exactSearch([workout,meal],'gym chicken','days')[0].entries,[meal,workout]);
 assert.equal(exactSearch([workout,meal],'gym chicken','days',{kind:'meal'}).length,0);
});
test('search excludes source data and trash, includes dates and restored records',()=>{
 assert.equal(exactSearch([meal],'secret').length,0);
 assert.equal(exactSearch([{...meal,deletedAt:'2025-01-14'}],'chicken').length,0);
 assert.equal(exactSearch([meal],'January 2025').length,1);
 assert.ok(!searchableText(meal).includes('secret'));
});
test('freshness tracks same revision replacements and photo changes',()=>{
 assert.notEqual(searchIdentity(workout),searchIdentity({...workout,text:'Swimming'}));
 assert.notEqual(searchIdentity(meal),searchIdentity({...meal,photo:'new.jpg'}));
});
test('amount currency and date constraints apply before Days matching',()=>{
 const money:Entry={id:'money',date:meal.date,kind:'money',text:'Gym',amount:20,currency:'AUD',category:'Fitness'};
 assert.equal(exactSearch([money],'gym','entries',{min:21}).length,0);
 assert.equal(exactSearch([money],'gym','entries',{currency:'USD'}).length,0);
 assert.equal(exactSearch([money],'gym','entries',{from:'2025-02-01'}).length,0);
 assert.equal(exactSearch([money],'gym','entries',{min:20,max:20,category:'Fitness'}).length,1);
});
