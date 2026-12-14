import {describe,expect,it} from 'vitest'
import {matches,highlights} from '../src/matches'
describe('SE-04/05 · literal phrase geometry',()=>{
 const words=['File','42','फ़ाइल','42'].map((text,i)=>({text,x:i*.2,y:.1,w:.15,h:.05}))
 it('keeps both occurrences and punctuation literal',()=>{
 expect(matches('a+b A+B aaab','a+b')).toEqual([{start:0,end:3},{start:4,end:7}])
 expect(matches('a.b aab','a.b')).toHaveLength(1)
 expect(matches('alpha',' ')).toEqual([])
 })
 it('highlights every word box in a mixed Hindi phrase',()=>{
 expect(highlights('File 42 फ़ाइल 42','42 फ़ाइल',words)).toEqual([[words[1],words[2]]])
 expect(highlights('File 42 फ़ाइल 42','42',words)).toEqual([[words[1]],[words[3]]])
 })
 it('uses original positions across whitespace and correction',()=>{
 expect(matches('new\n   file','NEW FILE')).toEqual([{start:0,end:11}])
 expect(highlights('Ref 42 फ़ाइल 42','Ref',words)).toEqual([[words[0]]])
 expect(highlights('Ref 42 फ़ाइल 42','42',[])).toEqual([[],[]])
 })
})
