import type {NextConfig} from 'next';
const devEval=process.env.NODE_ENV==='development'?" 'unsafe-eval'":"";
const config: NextConfig={
 poweredByHeader:false,devIndicators:false,serverExternalPackages:['sharp'],
 async headers(){return [{source:'/:path*',headers:[
 {key:'X-Content-Type-Options',value:'nosniff'},{key:'Referrer-Policy',value:'no-referrer'},
 {key:'Content-Security-Policy',value:"default-src 'self'; script-src 'self' 'unsafe-inline'"+devEval+"; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'"}
 ]},{source:'/sw.js',headers:[{key:'Cache-Control',value:'no-cache'}]}]}
};
export default config;
