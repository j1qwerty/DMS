"""Browser fixture smoke checks. Run against a local Vite server only.
Requires Python Playwright and Pillow; install Chromium with playwright install chromium.
DMS_TEST_CHROMIUM optionally selects an existing browser executable.
All API requests are intercepted, and no deployment is contacted.
"""
import os
import json, io, datetime
from urllib.parse import urlparse,parse_qs
from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright
now=datetime.datetime.now(datetime.timezone.utc).isoformat()
profile=dict(id=1,name="Demo Admin",role="Super Admin",department=None,login="mock",forced=False,
 rights="records.view records.edit records.delete documents.preview documents.capture documents.correct documents.retry documents.download studio.edit studio.publish locations.view locations.manage issue.view custody.manage users.view users.manage roles.manage masters.manage templates.manage records.import audit.view settings.manage employees.manage reports.view reports.export".split(),
 flags=dict(maps=True,barcode=False,physical=True,delivery=True),idleMinutes=30,seen=now,minLength=12,complex=True,types="pdf,jpg",maxBytes=50000000,retentionDays=30,language="en")
def master(id,g,code): return dict(id=id,group=g,code=code,en=code,hi=code,active=True,sort=id,color='neutral',version=1)
catalog=dict(masters=[master(1,'Department','General'),master(2,'Institution','Head office'),master(3,'Kind','File'),master(4,'Affiliation','Internal'),master(5,'Size','A4'),master(6,'Size','A0')]+[master(20+i,'Status',s) for i,s in enumerate(['Captured','Draft','In Progress','Pending Verification','Upload Pending','Uploaded'])],templates=[],people=[dict(id=1,name='Demo Admin',department=None,capture=True)],notices=[])
settings=dict(id=1,version=1,complex=True,reopen=True,maps=True,physical=True,barcode=False,delivery=True,retentionDays=30,minLength=12,expiryDays=0,history=5,failLimit=5,lockMinutes=15,jwtMinutes=10,idleMinutes=30,sessionHours=12,prefix='REC-{YYYY}-{SEQ:8}',types='pdf,jpg',maxBytes=50000000,folder='originals',ocr='eng+hin',engine='Tesseract',mode='Manual',destination='',timeout=60,attempts=4,language='en',reportRows=5000,backupHour=2)
def location(id,name,level,parent,capacity,count=3,occupied=2):
    return dict(place=dict(id=id,name=name,department=1,level=level,parent=parent,state='Active',layout='North side',version=1,capacity=capacity if level==3 else None),count=count,occupied=occupied,capacity=capacity,racks=1,configuredRacks=1)
places=[location(1,'Room North',0,None,40),location(2,'Section A',1,1,40),location(3,'Almirah B',2,2,40),location(4,'Rack 1',3,3,40)]
asset=dict(id=19,name='Sample A4 scan.jpg',current=True,edition=1,parentId=None,sourceOnly=False,size=5,review='Pending',state='Completed',progress=1,error='',sha='abc',version=1,bytes=5000,count=1,at=now,actorId=1,mime='image/jpeg',provenance='')
record=dict(id=11,number='REC-11',title='Sample record',department=1,institution=2,kind=3,affiliation=4,size=5,status='In Progress',maker=1,version=1,revision=1,batchId=None,at=now,updated=now,reason='An older remark',legacy='',label='',metadata='{}',templateId=None,files=[asset],events=[dict(actor='Demo Admin',action='start',at=now,revision=1,before='Draft',after='In Progress',reason='Last remark\nSecond line'),dict(actor='Demo Admin',action='create',at=now,revision=1,before='',after='Draft',reason='First remark')],deliveries=[],physical=None)
words=[dict(text='First',x=.1,y=.1,w=.12,h=.025),dict(text='line',x=.25,y=.105,w=.08,h=.02),dict(text='Second',x=.1,y=.18,w=.09,h=.028),dict(text='line',x=.24,y=.181,w=.10,h=.027)]
leaf=dict(page=1,native='',machine='First line Second line',correction=None,correctionBoxes=None,recognitionFailed=False,boxes=json.dumps(words),nativeBoxes='[]',review='Pending',confidence=97,version=1)
summary=[dict(status=s,count=1+i,distinct=1+i,pages=i*4) for i,s in enumerate(['Captured','Draft','In Progress','Pending Verification','Upload Pending','Uploaded'])]
empty=dict(items=[],total=0,page=1,take=20)
img=Image.new('RGB',(420,594),'white'); d=ImageDraw.Draw(img); d.text((45,60),'First line',fill='black'); d.text((45,100),'Second line',fill='black'); out=io.BytesIO(); img.save(out,format='JPEG'); jpeg=out.getvalue()
writes=[]
record_searches=[]
def handle(route):
    req=route.request; path=urlparse(req.url).path; method=req.method
    if path=='/api/refresh': val=dict(token='fake-token',profile=profile)
    elif path=='/api/me': val=profile
    elif path=='/api/catalog': val=catalog
    elif path=='/api/locations':
        if method=='POST':
            writes.append(req.post_data_json); route.fulfill(status=200,body=''); return
        val=places
    elif path.startswith('/api/locations/') and method=='DELETE':
        writes.append(path); route.fulfill(status=200,body=''); return
    elif path=='/api/settings':
        if method=='PUT':
            settings.update(req.post_data_json); writes.append(req.post_data_json); route.fulfill(status=200,body=''); return
        val=settings
    elif path=='/api/roles': val=dict(roles=[],permissions=[])
    elif path=='/api/employees': val=[]
    elif path.startswith('/api/reports/'): val=dict(summary=summary,results=empty)
    elif path=='/api/records':
        record_searches.append(parse_qs(urlparse(req.url).query)); val=dict(empty,hits=[])
    elif path=='/api/records/11': val=record
    elif path=='/api/files/19/pages/1': val=leaf
    elif path=='/api/files/19/studio': val=dict(pages=[dict(key='19.1',file=19,page=1,turn=90,mode='original')],version=1,dirty=False,undo=False,redo=False)
    elif path=='/api/files/19/preview' or path=='/api/files/19/render/1':
        route.fulfill(status=200,body=jpeg,content_type='image/jpeg');return
    elif path.startswith('/api/'): val=empty
    else: route.abort(); return
    route.fulfill(status=200,content_type='application/json',body=json.dumps(val))
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get('DMS_TEST_CHROMIUM'),args=['--no-sandbox'])
    ctx=browser.new_context(viewport={'width':1440,'height':900})
    ctx.add_init_script("localStorage.setItem('fresh.session','1');localStorage.setItem('fresh-api-endpoint','http://localhost:5299');localStorage.setItem('welcome-1','1')")
    ctx.route('**/api/**',handle); ctx.route('**/pulse/**',lambda r:r.abort()); page=ctx.new_page()
    errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    page.on('dialog',lambda d:d.accept())
    def visit(path, selector):
        page.goto('http://127.0.0.1:5173'+path);page.locator(selector).first.wait_for(timeout=20000)
    visit('/physical','.location-card'); assert page.get_by_text('Rack 1',exact=True).is_visible(); assert page.get_by_text('3 / 40',exact=True).count()==4
    assert page.get_by_role('button',name='Delete Room North').is_disabled()
    page.get_by_role('button',name='Edit Rack 1').click();page.get_by_label('Approximate file capacity').fill('60');page.get_by_role('button',name='Save',exact=True).click();page.wait_for_timeout(500);assert writes[-1]['capacity']==60
    page.screenshot(path=f'{os.environ["DMS_SMOKE_SCREENSHOTS"]}/location.png', full_page=True) if os.environ.get('DMS_SMOKE_SCREENSHOTS') else None
    print('PASS physical hierarchy, occupancy, blocked delete, edit payload')
    page.get_by_role('link',name='View assigned files (3)').click()
    page.locator('select[name=shelf]').wait_for(timeout=5000)
    assert page.locator('select[name=shelf]').input_value()=='4'
    page.get_by_role('textbox',name='Search',exact=True).fill('sample')
    page.get_by_role('button',name='Search',exact=True).click()
    page.wait_for_function("new URLSearchParams(location.search).get('q') === 'sample'")
    page.wait_for_timeout(500)
    assert record_searches[-1].get('shelf')==['4'] and record_searches[-1].get('q')==['sample'],record_searches
    print('PASS rack link and subsequent filtered search')
    visit('/admin/settings','.settings-panel');page.get_by_role('button',name='Workflow',exact=True).click();page.get_by_role('button',name='Edit settings').click(); assert page.get_by_label('Keep deleted documents (days)').is_visible();page.get_by_label('Keep deleted documents (days)').fill('45');page.get_by_role('button',name='Save',exact=True).click();page.wait_for_timeout(500);assert writes[-1]['retentionDays']==45 and writes[-1]['engine']=='Tesseract';page.screenshot(path='admin-smoke.tmp.png', full_page=True)
    for route in ['users','roles','masters','templates','import','audit','employees']:
        visit('/admin/'+route,'.admin-content'); assert page.locator('.admin-tabs a.active').count()==1
    print('PASS settings category, edit payload and each admin navigation link')
    visit('/reports','.report-metric');assert page.locator('.report-metric').count()==6
    print('PASS report summary cards')
    visit('/records/11?file=19&page=1','.transcript'); assert page.locator('.transcript').inner_text()=='First line\nSecond line'
    assert page.locator('.record-remark').inner_text().find('Last remark') >=0; assert page.get_by_text('First remark',exact=True).is_visible()
    page.get_by_role('button',name='Full screen').click();assert page.locator('.viewer.expanded').is_visible();assert page.evaluate("document.body.style.overflow")=='hidden';page.screenshot(path=f'{os.environ["DMS_SMOKE_SCREENSHOTS"]}/viewer.png') if os.environ.get('DMS_SMOKE_SCREENSHOTS') else None;page.keyboard.press('Escape');assert page.locator('.viewer.expanded').count()==0
    print('PASS reconstructed OCR lines, last remark, all history, fullscreen and Escape')
    visit('/records/11?studio=19','.stage-image img');page.locator('.stage-image img').evaluate("(e) => e.decode()")
    stage=page.locator('.stage-image').bounding_box();image=page.locator('.stage-image img').bounding_box();assert stage['height']>300
    assert image['width']<=stage['width']+1 and image['height']<=stage['height']+1,(stage,image)
    page.screenshot(path=f'{os.environ["DMS_SMOKE_SCREENSHOTS"]}/studio.png', full_page=True) if os.environ.get('DMS_SMOKE_SCREENSHOTS') else None
    print('PASS rotated page fit and taller studio preview',stage,image)
    page.set_viewport_size({'width':390,'height':844}); visit('/physical','.location-card');assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
    visit('/admin/settings','.settings-panel');assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
    print('PASS mobile layout bounds');assert not errors,errors
    browser.close()
