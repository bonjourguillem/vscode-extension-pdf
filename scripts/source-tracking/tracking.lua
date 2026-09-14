-- Attribute provenance is attached while TeX executes each instrumented source
-- span. PDF marked content is added only after line breaking and shaping.
local M = {}
pdfsourcetrack = M
local attr = luatexbase.new_attribute('pdfsourcetrack')
local stack, segments = {}, {}
local page, mcid = 0, 0
function M.enter(id)
  stack[#stack+1] = tex.getattribute(attr)
  tex.setattribute(attr, id)
end
function M.leave()
  assert(#stack > 0, 'Unbalanced source tracking scope')
  tex.setattribute(attr, table.remove(stack))
end
local function literal(data)
  local n = node.new('whatsit', 'pdf_literal')
  n.mode, n.data = 1, data
  return n
end
local glyph, hlist, vlist, disc = node.id('glyph'), node.id('hlist'), node.id('vlist'), node.id('disc')
local function mark(head)
  local current, active = head, nil
  while current do
    local nextnode = current.next
    local id = current.id == glyph and node.has_attribute(current, attr) or nil
    -- Close at non-glyph nodes as they may change PDF state or contain boxes.
    if active and id ~= active then
      head = node.insert_before(head, current, literal('EMC'))
      active = nil
    end
    if id and not active then
      mcid = mcid + 1
      segments[#segments+1] = string.format('[%d,%d,%d]', page, mcid, id)
      head = node.insert_before(head, current, literal('/Span <</MCID '..mcid..'>> BDC'))
      active = id
    end
    if current.id == hlist or current.id == vlist then
      current.head = mark(current.head)
    elseif current.id == disc then
      current.pre = mark(current.pre)
      current.post = mark(current.post)
      current.replace = mark(current.replace)
    end
    current = nextnode
  end
  if active then head = node.insert_after(head, node.tail(head), literal('EMC')) end
  return head
end
function M.shipout()
  page, mcid = page + 1, 0
  local box = tex.box['ShipoutBox']
  if box then box.head = mark(box.head) end
end
function M.finish()
  assert(#stack == 0, 'Unbalanced source tracking at end of document')
  local file = assert(io.open(tex.jobname..'.pdfsource-segments.json', 'w'))
  file:write('[', table.concat(segments, ','), ']')
  file:close()
end
return M
