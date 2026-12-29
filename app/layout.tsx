import type {Metadata,Viewport} from 'next';
import './globals.css';
export const metadata:Metadata={title:'Life Log',description:'Your private daily journal',manifest:'/manifest.webmanifest',robots:{index:false,follow:false},appleWebApp:{capable:true,title:'Life Log',statusBarStyle:'default'},icons:{apple:'/apple-icon.png',icon:'/icon.svg'}};
export const viewport:Viewport={width:'device-width',initialScale:1,viewportFit:'cover',themeColor:[{media:'(prefers-color-scheme: light)',color:'#ffffff'},{media:'(prefers-color-scheme: dark)',color:'#101113'}]};
export default function Layout({children}:{children:React.ReactNode}){
 return <html lang="en-AU" suppressHydrationWarning><body><script dangerouslySetInnerHTML={{__html:`try{let m=localStorage.getItem('appearance')||'system';document.documentElement.dataset.mode=m}catch{}`}}/>{children}</body></html>;
}
