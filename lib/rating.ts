export const labels={good:'Good',mid:'Mid',below_average:'Below average',memorable:'Memorable'};
export type Rating=keyof typeof labels;
export const choices=Object.keys(labels) as Rating[];
export type DayRating={day:string,rating:Rating|null,revision:number,updatedAt:string,createdAt:string,origin:'manual'|'xlsx'};
export type Ratings=Record<string,DayRating>;
export type RatingFilter=Rating|'unrated';
export const rated=(ratings:Ratings,day:string,filter?:RatingFilter)=>!filter||(ratings[day]?.rating??'unrated')===filter;
export const ratingSchema="CREATE TABLE IF NOT EXISTS day_ratings(day TEXT PRIMARY KEY,rating TEXT CHECK(rating IN ('good','mid','below_average','memorable')),revision INTEGER NOT NULL,createdAt TEXT NOT NULL,updatedAt TEXT NOT NULL,source TEXT NOT NULL)";
