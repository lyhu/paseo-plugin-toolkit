// Mirrors the shape of Paseo 0.18's minified highlight module closely enough to exercise the
// patch: a language table, a filename map, and getLanguageForFile's basename handling.
export const fixtureBundle = `__d(function(g,r,i,a,m,e,d){
var s=r(d[0]);
const te={sh:s.StreamLanguage.define({token(t){t.skipToEnd();return null}}),js:{existing:true}};
const ie=new Map([["CMakeLists.txt",te.sh]]);
e.getLanguageForFile=ge;e.getParserForFile=ue;e.getSupportedExtensions=function(){return Object.keys(te)};
function ge(s){const n=s.slice(Math.max(s.lastIndexOf("/"),s.lastIndexOf("\\\\"))+1);if("dockerfile"===n.toLowerCase())return te.sh;const t=ie.get(n);if(t)return t;const u=n.lastIndexOf(".");if(-1===u&&n!==s)return null;const l=n.slice(u+1).toLowerCase();return l?te[l]??null:null}
function ue(s){return ge(s)?.parser??null}
},353,[354]);`;
