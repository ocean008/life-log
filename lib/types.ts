export type Currency='AUD'|'USD'|'THB'|'LAK';
export type Entry={
 id:string;date:string;kind:'money'|'meal'|'weight'|'recap'|'sleep'|'exercise'|'dream'|'accomplishment'|'note'|'balance'|'workout';
 text?:string;amount?:number;direction?:'income'|'expense';currency?:Currency;category?:string;
 kg?:number;kcal?:number;meal?:string;photo?:string;photoData?:string;
 revision?:number;deletedAt?:string;coverAt?:string;
 source?:{file:string;sheet:string;row:number;cells:string[];[k:string]:unknown};createdAt?:string;
};
export type Draft=Omit<Entry,'id'|'photo'|'source'|'createdAt'|'revision'|'deletedAt'|'coverAt'> & {makeCover?: boolean};
export type Change = {
 opId: string;
 id: string;
 baseRevision: number;
 action: 'edit' | 'delete' | 'restore' | 'removePhoto' | 'cover';
 draft?: Draft;
};
