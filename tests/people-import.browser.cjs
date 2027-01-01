/* eslint-disable @typescript-eslint/no-require-imports -- Synthetic browser harness. */
// Run against a loopback Next server. All API/Auth/data requests are intercepted;
// no invitation, credential, or person is sent to an external service.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { crc32, deflateRawSync } = require('node:zlib')
const path = require('node:path')
const base = process.env.TEST_BASE_URL || 'http://127.0.0.1:3047'
assert.ok(['127.0.0.1', 'localhost'].includes(new URL(base).hostname))
const envFile = ['.env.local', '.env'].find(file => fs.existsSync(file))
const sourceUrl = process.env.TEST_SUPABASE_URL || (envFile && fs.readFileSync(envFile,'utf8').match(/^NEXT_PUBLIC_SUPABASE_URL=["']?([^\s"']+)/m)?.[1]) || 'https://workflow-test.supabase.co'
assert.ok(sourceUrl, 'Set TEST_SUPABASE_URL to the URL compiled into the local build')
const org = '22222222-2222-4222-8222-222222222222'
const user = { id:'11111111-1111-4111-8111-111111111111', aud:'authenticated', role:'authenticated', email:'synthetic@example.invalid', app_metadata:{}, user_metadata:{} }
const token = Buffer.from('{"alg":"HS256"}').toString('base64url') + '.' + Buffer.from(JSON.stringify({sub:user.id,session_id:'33333333-3333-4333-8333-333333333333',exp:Math.floor(Date.now()/1000)+36000})).toString('base64url') + '.synthetic'
const session = { access_token:token, refresh_token:'synthetic', expires_at:Math.floor(Date.now()/1000)+36000, expires_in:36000, token_type:'bearer', user }
// Tiny deterministic OOXML package for the two common cell encodings:
// shared strings (Excel/Sheets) and inline strings (common exporters).
function workbookFixture(oversized = false, { badChecksum = false, tooManyRows = false } = {}) {
  const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
  const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const packages = 'http://schemas.openxmlformats.org/package/2006/relationships'
  const sheet = rows => `<worksheet xmlns="${ns}"><sheetData>${rows}</sheetData></worksheet>`
  const inline = (ref, value) => `<c r="${ref}" t="inlineStr"><is><t>${value}</t></is></c>`
  const entries = {
    'xl/workbook.xml': `<workbook xmlns="${ns}" xmlns:r="${office}"><sheets><sheet name="North roster" sheetId="1" r:id="rId1"/><sheet name="South roster" sheetId="2" r:id="rId2"/><sheet name="Archived" state="veryHidden" sheetId="3" r:id="rId3"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${packages}"><Relationship Id="rId1" Type="${office}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${office}/worksheet" Target="/xl/worksheets/sheet2.xml"/><Relationship Id="rId3" Type="${office}/worksheet" Target="worksheets/sheet3.xml"/></Relationships>`,
    'xl/sharedStrings.xml': `<sst xmlns="${ns}"><si><t>0001</t></si></sst>`,
    'xl/worksheets/sheet1.xml': sheet(`<row r="1">${inline('A1','external_id')}${inline('B1','first_name')}</row><row r="3"><c r="A3" t="s"><v>0</v></c>${inline('B3','Leading zero')}</row><row r="4"><c r="A4" s="1"><v>7</v></c>${inline('B4','Numeric ID')}</row><row r="5">${inline('A5','formula')}<c r="B5" t="str"><f>"Cached"</f><v>Cached</v></c></row><row r="7">${inline('A7','0008')}${inline('B7','Another Person')}</row>`),
    'xl/worksheets/sheet2.xml': sheet(`<row r="1">${inline('A1','external_id')}${inline('B1','first_name')}</row><row r="2">${inline('A2','South-1')}${inline('B2','Second sheet')}</row>`),
  }
  if (oversized) entries['xl/worksheets/sheet3.xml'] = ' '.repeat(13 * 1024 * 1024)
  if (tooManyRows) entries['xl/worksheets/sheet2.xml'] = sheet(`<row r="1">${inline('A1','external_id')}${inline('B1','first_name')}</row>` +
    Array.from({length:101},(_,i)=>`<row r="${i+2}">${inline('A'+(i+2),'X'+i)}${inline('B'+(i+2),'Fictional Person')}</row>`).join(''))
  const local = [], central = []
  let at = 0, dirLength = 0
  for (const [name, xml] of Object.entries(entries)) {
    const file = Buffer.from(name), raw = Buffer.from(xml), compressed = deflateRawSync(raw), checksum = badChecksum && name==='xl/workbook.xml' ? (crc32(raw)^1)>>>0 : crc32(raw)
    const a = Buffer.alloc(30), b = Buffer.alloc(46)
    a.writeUInt32LE(0x04034b50,0); a.writeUInt16LE(20,4); a.writeUInt16LE(8,8); a.writeUInt32LE(checksum,14)
    a.writeUInt32LE(compressed.length,18); a.writeUInt32LE(raw.length,22); a.writeUInt16LE(file.length,26)
    b.writeUInt32LE(0x02014b50,0); b.writeUInt16LE(20,4); b.writeUInt16LE(20,6); b.writeUInt16LE(8,10); b.writeUInt32LE(checksum,16)
    b.writeUInt32LE(compressed.length,20); b.writeUInt32LE(raw.length,24); b.writeUInt16LE(file.length,28); b.writeUInt32LE(at,42)
    local.push(a,file,compressed); central.push(b,file); at += a.length + file.length + compressed.length; dirLength += b.length + file.length
  }
  const tail = Buffer.alloc(22)
  tail.writeUInt32LE(0x06054b50,0); tail.writeUInt16LE(central.length/2,8); tail.writeUInt16LE(central.length/2,10)
  tail.writeUInt32LE(dirLength,12); tail.writeUInt32LE(at,16)
  return Buffer.concat([...local,...central,tail])
}
;(async()=>{
  const browser = await chromium.launch({executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH,headless:true})
  const context = await browser.newContext({viewport:{width:390,height:844}})
  const errors=[], calls=[], existing=new Set(), evidence=[]
  let denied=false, readonly=false, currentOrg=org, failInvitation=true, capacityLimit=10, malformedPlan=false
  try {
    await context.addInitScript(({key,session})=>{
      localStorage.setItem(key,JSON.stringify(session))
      const text=File.prototype.text
      File.prototype.text = async function () {
        if(this.name!=='slow.csv')return text.call(this)
        window.__startedSlowRoster = true
        await new Promise(resolve=>{window.__finishSlowRoster = resolve})
        return text.call(this)
      }
    }, {key:`sb-${new URL(sourceUrl).hostname.split('.')[0]}-auth-token`,session})
    await context.route('**/*', async route=>{
      const request=route.request(), url=new URL(request.url()), name=url.pathname.split('/').pop()
      if(url.origin===base){
        if(url.pathname==='/api/pin-status')return route.fulfill({json:{hasPin:true,resetRequired:false}})
        if(url.pathname==='/api/session-policy')return route.fulfill({json:{enabled:false}})
        if(url.pathname==='/api/invite-user'){
          const body=request.postDataJSON();calls.push(body)
          assert.equal(body.organizationId,org)
          assert.match(body.email, /@example\.invalid$/)
          if(failInvitation){failInvitation=false;return route.fulfill({status:503,json:{error:'Synthetic timeout'}})}
          return route.fulfill({json:{invited:true,user_id:'synthetic-new-account'}})
        }
        if(url.pathname.startsWith('/api/'))return route.fulfill({json:{}})
        return route.continue()
      }
      if(url.origin!==new URL(sourceUrl).origin)return route.abort()
      let data=[]
      const singular=(request.headers().accept||'').includes('vnd.pgrst.object')
      if(name==='user')data=user
      if(name==='users')data=singular?{...user,full_name:'Synthetic Owner',organization_id:org,role:'owner',status:'active'}:[]
      if(name==='organization_terminology')data={client_plural:'Students',client_singular:'Student',frontline_plural:'Teachers',frontline_singular:'Teacher',session_plural:'Lessons',session_singular:'Lesson'}
      if(name==='organization_locations')data=[{id:'north',name:'North',active:true},{id:'inactive',name:'Retired',active:false}]
      if(name==='current_organization_id')data=currentOrg
      if(name==='effective_capabilities')data={userId:user.id,organizationId:currentOrg,clients:!denied,users:!denied,sessions:true,reports:true,reviews:true,billing:true,accessRequests:true,canWrite:!readonly,owner:true,reportingTimezone:null,reportingToday:null}
      if(name==='subscription_access')data={canWrite:!readonly,canFinishSession:true,managed:false,classroomPlan:{tier:'free',paidUntil:null,limits:{classrooms:1,children:malformedPlan ? null : capacityLimit,staff:10},usage:{classrooms:1,children:existing.size,staff:1}}}
      if(name.startsWith('can_'))data=!denied
      if(name==='clients'){
        assert.equal(url.searchParams.get('organization_id'),`eq.${org}`)
        data=[...existing].map(import_external_id=>({import_external_id}))
      }
      if(name==='import_clients'){
        assert.ok(!denied&&!readonly)
        const body=request.postDataJSON();calls.push(body)
        assert.equal(body.p_location_id,'north')
        data=body.p_rows.map(row=>{const status=existing.has(row.external_id)?'skipped':'created';existing.add(row.external_id);return {external_id:row.external_id,status}})
      }
      return route.fulfill({json:data})
    })
    const page=await context.newPage()
    page.on('pageerror',error=>errors.push(error.message))
    page.setDefaultTimeout(10000)
    const open=async()=>{await page.goto(base+'/team-management/import');await page.getByRole('heading',{name:'Import people',exact:true}).waitFor();await page.locator('[data-workspace-startup]:not([inert])').waitFor();await page.getByLabel('Branch for this list').locator('option').filter({hasText:'North'}).waitFor({state:'attached'})}
    const load=async(text)=>{await page.getByLabel('Paste spreadsheet cells').fill(text);await page.getByRole('button',{name:'Load pasted rows',exact:true}).click()}
    await open()
    const backToPeople=page.getByRole("link",{name:"Back to People",exact:true})
    assert.equal(await backToPeople.getAttribute("href"),"/team-management")
    assert.ok(await backToPeople.evaluate(el=>el.classList.contains("rj-button-action")&&!el.classList.contains("underline")),"Import return is a visible action")
    assert.equal(await page.getByLabel('Branch for this list').locator('option').filter({hasText:'Retired'}).count(),0)
    const guide=page.getByRole('link',{name:'Import guide',exact:true})
    assert.equal(await guide.getAttribute('href'),'/resources/workspace-help#roster-import')
    assert.equal(await guide.getAttribute('target'),'_blank')
    for(const method of ['api','sftp']){
      await page.getByRole('combobox',{name:/^Method/}).selectOption(method)
      await page.getByText('No connection is configured.',{exact:false}).waitFor()
      assert.equal(await page.getByLabel('Excel, CSV, or TSV file').count(),0)
      assert.equal(calls.length,0)
    }
    await page.getByRole('combobox',{name:/^Method/}).selectOption('file')
    await load('external_id\tfirst_name')
    await page.getByRole('alert').filter({hasText:'at least one person'}).waitFor()
    const xlsx = (buffer, name = 'two-rosters.xlsx') => page.getByLabel('Excel, CSV, or TSV file').setInputFiles({name,mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer})
    await xlsx(workbookFixture(), 'two-rosters.xlsx')
    const picker = page.getByRole('combobox', { name:/Worksheet/ })
    await picker.waitFor()
    assert.deepEqual(await picker.locator('option').allTextContents(), ['Choose one worksheet','North roster','South roster'])
    assert.equal(await page.getByRole('button',{name:'Preview import',exact:true}).count(),0)
    await picker.selectOption({label:'South roster'})
    await page.getByText('two-rosters.xlsx: 1 rows loaded.',{exact:true}).waitFor()
    await page.getByLabel('Branch for this list').selectOption('north')
    await page.getByRole('button',{name:'Preview import',exact:true}).click()
    await page.getByRole('cell',{name:'Second sheet',exact:true}).waitFor()
    await picker.selectOption({label:'North roster'})
    await page.getByText('two-rosters.xlsx: 4 rows loaded.',{exact:true}).waitFor()
    assert.equal(await page.getByRole('cell',{name:'Second sheet',exact:true}).count(),0)
    capacityLimit=1
    await page.getByRole('button',{name:'Preview import',exact:true}).click()
    await page.getByText(/2 selected of 2 ready; 2 need fixes/).waitFor()
    await page.getByText('Store the external ID as text in Excel', {exact:false}).waitFor()
    await page.getByText('A mapped cell contains a formula', {exact:false}).waitFor()
    assert.equal(await page.getByRole('button',{name:'Import 2 students',exact:true}).isDisabled(),true)
    await page.getByRole('button',{name:'Clear selection',exact:true}).click()
    assert.equal(await page.getByRole('button',{name:'Import 0 students',exact:true}).isDisabled(),true)
    assert.equal(calls.length,0)
    await page.getByLabel('Select source row 3',{exact:true}).check()
    await page.getByText(/0 of 1 children counted now; 1 after importing/).waitFor()
    const importOne=page.getByRole('button',{name:'Import 1 students',exact:true})
    const branchRead='**/rest/v1/organization_locations*'
    const branchFailure=route=>route.fulfill({status:503,json:{message:'Synthetic branch directory outage'}})
    await page.route(branchRead,branchFailure)
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')))
    await page.getByRole('alert').filter({hasText:'Last verified branch selection shown'}).waitFor()
    assert.equal(await importOne.isDisabled(),true,'a prior ready preview cannot import during uncertain branch access')
    assert.equal(await page.getByRole('button',{name:'Preview import',exact:true}).isDisabled(),true)
    assert.equal(calls.length,0)
    await page.unroute(branchRead,branchFailure)
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')))
    await page.getByRole('alert').filter({hasText:'Last verified branch selection shown'}).waitFor({state:'hidden'})
    assert.equal(await importOne.isDisabled(),false,'same verified directory allows the deliberately selected import again')
    malformedPlan=true
    await importOne.click()
    await page.getByRole('alert').filter({hasText:'Unable to verify plan limits'}).waitFor()
    assert.equal(calls.length,0,'malformed current plan is not treated as unlimited')
    malformedPlan=false
    capacityLimit=0
    await importOne.click()
    await page.getByRole('alert').filter({hasText:'Your free plan allows 0 children'}).first().waitFor()
    assert.equal(calls.length,0,'confirmation rechecks current plan')
    capacityLimit=1
    await page.getByRole('button',{name:'Preview import',exact:true}).click()
    await page.getByLabel('Select source row 7',{exact:true}).uncheck()
    await importOne.click()
    await page.getByRole('cell',{name:'Created',exact:true}).waitFor()
    assert.equal(calls.length,1)
    assert.deepEqual(calls[0].p_rows.map(row=>row.external_id),['0001'],'leading zeros are preserved and only one selected row is sent')
    await xlsx(workbookFixture(true), 'too-large.xlsx')
    await page.getByRole('alert').filter({hasText:'too large to expand safely'}).waitFor()
    // A well-formed XML package with an incorrect CRC must not open.
    await xlsx(workbookFixture(false,{badChecksum:true}),'damaged.xlsx')
    await page.getByRole('alert').filter({hasText:'Unable to read this .xlsx workbook'}).waitFor()
    assert.equal(await page.getByRole('button',{name:'Preview import',exact:true}).count(),0)
    await xlsx(workbookFixture(false,{tooManyRows:true}),'many-rows.xlsx')
    await picker.selectOption({label:'South roster'})
    await page.getByRole('alert').filter({hasText:'more than 100 people'}).waitFor()
    assert.equal(await page.getByRole('button',{name:'Preview import',exact:true}).count(),0)
    await xlsx(Buffer.alloc(1024*1024+1),'oversized-file.xlsx')
    await page.getByRole('alert').filter({hasText:'1 MB'}).waitFor()
    assert.equal(calls.length,1,'malformed and oversized files never submit')
    await page.getByLabel('Excel, CSV, or TSV file').setInputFiles({name:'broken.csv',mimeType:'text/csv',buffer:Buffer.from('external_id,first_name\nC-001,"open')})
    await page.getByRole('alert').filter({hasText:'unfinished quoted value'}).waitFor()
    capacityLimit=10
    const rosterFile = page.getByLabel('Excel, CSV, or TSV file')
    await rosterFile.setInputFiles({name:'slow.csv',mimeType:'text/csv',buffer:Buffer.from('external_id,first_name\nSlow,Slow Name')})
    await page.waitForFunction(()=>window.__startedSlowRoster)
    await rosterFile.setInputFiles({name:'newer.csv',mimeType:'text/csv',buffer:Buffer.from('external_id,first_name\nNew,New Name')})
    await page.getByText('newer.csv: 1 rows loaded.',{exact:true}).waitFor()
    await page.evaluate(()=>window.__finishSlowRoster())
    await page.getByRole('button',{name:'Preview import',exact:true}).click()
    await page.getByRole('cell',{name:'New Name',exact:true}).waitFor()
    assert.equal(await page.getByRole('cell',{name:'Slow Name',exact:true}).count(),0)
    await load('external_id\tfirst_name\n0001\tSam\n0002\t\n0001\tDuplicate\n0003\tJo')
    await page.getByLabel('Branch for this list').selectOption('north')
    await page.getByRole('button',{name:'Preview import',exact:true}).click()
    await page.getByText(/1 selected of 1 ready; 2 need fixes; 1 skipped/,{exact:true}).waitFor()
    const importButton=page.getByRole('button',{name:'Import 1 students',exact:true})
    currentOrg='other'
    await importButton.click()
    await page.getByRole('alert').filter({hasText:'business context changed'}).waitFor()
    assert.equal(calls.length,1)
    currentOrg=org
    await importButton.click()
    await page.getByText(/0 selected of 0 ready; 2 need fixes; 1 skipped; 1 completed/,{exact:false}).waitFor().catch(async error=>{console.log(await page.locator('main').innerText());console.log(JSON.stringify(calls));throw error})
    assert.equal(calls.length,2)
    assert.equal(calls[1].p_rows[0].external_id,'0003')
    await page.getByRole('button',{name:'Preview import',exact:true}).click()
    await page.getByText(/0 selected of 0 ready; 2 need fixes; 2 skipped/,{exact:true}).waitFor()
    await page.getByLabel('People to import').selectOption('staff')
    await load('full_name\temail\trole\nAlex Example\talex@example.invalid\tteacher\nJo Example\tjo@example.invalid\tstaff\nUnselected Example\tomit@example.invalid\tteacher\nElevated Example\tadmin@example.invalid\tadmin')
    await page.getByRole('button',{name:'Preview import',exact:true}).click()
    await page.getByText(/0 selected of 3 ready; 1 need fixes/,{exact:true}).waitFor()
    assert.equal(calls.length,2,'preview sends no invitations')
    assert.equal(await page.getByRole('button',{name:'Request 0 invitation(s)',exact:true}).isDisabled(),true)
    await page.getByLabel('Select source row 2',{exact:true}).check()
    await page.getByLabel('Select source row 3',{exact:true}).check()
    await page.getByRole('button',{name:'Request 2 invitation(s)',exact:true}).click()
    await page.getByRole('alert').filter({hasText:'Invitations paused'}).waitFor()
    assert.equal(calls.length,3,'first failure pauses subsequent rows')
    await page.getByRole('button',{name:'Request 1 invitation(s)',exact:true}).click()
    await page.getByText('Invitation request accepted — delivery unverified',{exact:true}).waitFor()
    assert.equal(calls.length,4)
    assert.equal(calls[3].email,'jo@example.invalid','uncertain row is not automatically retried')
    await page.getByRole('button',{name:'Preview import',exact:true}).click()
    await page.getByText('Previous invitation uncertain — review People before retrying',{exact:true}).waitFor()
    assert.equal(calls.length,4,'preview does not retry uncertain or unselected invitations')
    for(const width of [320,390,768,1280]){
      await page.setViewportSize({width,height:900})
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
      evidence.push({width,overflow:false})
    }
    const dir=process.env.TEST_EVIDENCE_DIR||'work/people-import-evidence'
    fs.mkdirSync(dir,{recursive:true})
    await page.setViewportSize({width:390,height:844})
    await page.screenshot({path:path.join(dir,'staff-mobile.png'),fullPage:true})
    await page.getByLabel('People to import').selectOption('clients')
    await page.getByLabel('Excel, CSV, or TSV file').setInputFiles({name:'synthetic.tsv',mimeType:'text/tab-separated-values',buffer:Buffer.from('external_id\tfirst_name\n0004\tTsv Example')})
    await page.getByText('synthetic.tsv: 1 rows loaded.',{exact:true}).waitFor()
    await page.getByRole('button',{name:'Preview import',exact:true}).click()
    await page.getByText(/1 selected of 1 ready; 0 need fixes; 0 skipped/,{exact:true}).waitFor()
    await page.getByLabel('Excel, CSV, or TSV file').setInputFiles({name:'unsupported.xlsx',mimeType:'application/octet-stream',buffer:Buffer.from('synthetic')})
    await page.getByRole('alert').filter({hasText:'Unable to read this .xlsx workbook'}).waitFor()
    await load('external_id\tfirst_name\n0005\t')
    await page.getByRole('button',{name:'Preview import',exact:true}).click()
    await page.getByText(/0 selected of 0 ready; 1 need fixes; 0 skipped/,{exact:true}).waitFor()
    assert.equal(await page.getByRole('button',{name:'Import 0 students',exact:true}).isDisabled(),true)
    for(const source of ['brightwheel','procare','playground','famly','lillio']){
      await page.getByLabel('Exported from').selectOption(source)
      const idColumn=source==='brightwheel'?'Brightwheel ID':source==='playground'?'Student ID':'Child ID'
      await page.getByLabel('Excel, CSV, or TSV file').setInputFiles({name:`${source}-synthetic.csv`,mimeType:'text/csv',buffer:Buffer.from(`Last Name,${idColumn},First Name,Unrelated Column\nExample,0009,Source Example,Ignored`)})
      await page.getByRole('button',{name:'Preview import',exact:true}).click()
      await page.getByRole('alert').filter({hasText:'Confirm that this roster'}).waitFor()
      await page.getByLabel('I reviewed the exported roster').check()
      await page.getByLabel('ID namespace (optional)').fill(`${source}.site1`)
      await page.getByRole('button',{name:'Preview import',exact:true}).click()
      await page.getByText(/1 selected of 1 ready; 0 need fixes; 0 skipped/,{exact:true}).waitFor()
      await page.getByRole('cell',{name:`${source}.site1:0009`,exact:true}).waitFor()
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390)
      assert.equal(calls.length,4,'source preview sends no writes')
    }
    await page.getByLabel('Exported from').selectOption('brightwheel')
    await page.getByLabel('People to import').selectOption('staff')
    await load('Name\tEmail\tRole\tStatus\nVendor Teacher\tvendor@example.invalid\tTeacher\tactive\nInactive Teacher\tinactive@example.invalid\tTeacher\tinactive')
    await page.getByRole('combobox',{name:/^ReJoyce role for Teacher/}).selectOption('teacher')
    await page.getByRole('button',{name:'Preview import',exact:true}).click()
    await page.getByText(/0 selected of 1 ready; 0 need fixes; 1 skipped/,{exact:true}).waitFor()
    await page.screenshot({path:path.join(dir,'brightwheel-mobile.png'),fullPage:true})
    assert.equal(calls.length,4)
    await page.getByLabel('Exported from').selectOption('generic')
    for(const restriction of ['permission','subscription']){
      denied=restriction==='permission';readonly=restriction==='subscription'
      await open()
      if(denied){await page.getByText('Management permission is required for this list.').waitFor();assert.equal(await page.getByLabel('Paste spreadsheet cells').isDisabled(),true)}
      else {
        await page.getByLabel('People to import').selectOption('staff')
        await load('full_name\temail\trole\nRead Only\tro@example.invalid\tstaff')
        await page.getByRole('button',{name:'Preview import',exact:true}).click()
        await page.getByLabel('Select source row 2',{exact:true}).check()
        assert.equal(await page.getByRole('button',{name:'Request 1 invitation(s)',exact:true}).isDisabled(),true)
      }
      assert.equal(calls.length,4)
    }
    assert.deepEqual(errors,[])
    fs.writeFileSync(path.join(dir,'results.json'),JSON.stringify({passed:true,syntheticOnly:true,calls:calls.length,sourceProfiles:['brightwheel','procare','playground','famly','lillio'],layouts:evidence,pageErrors:errors},null,2))
    console.log('Synthetic import browser checks passed: XLSX sheet selection, Excel text IDs, expansion bounds, capacity and exact row selection, CSV/paste, tenant and invitation protections, four responsive widths.')
  } finally {await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1})
