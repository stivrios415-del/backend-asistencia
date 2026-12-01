// Genera gráficas nativas de Excel (exceljs no las soporta) editando el XML del .xlsx.
const JSZip = require('jszip');

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function generarChartBarrasXml(series, titulo, colorPrimario = '143C65', colorSecundario = '256D5B') {
  const colores = [colorPrimario, 'E53E3E', colorSecundario, 'F18F01', 'A23B72'];
  const seriesXml = series.map((s, sIdx) => {
    const color = colores[sIdx % colores.length];
    const ptsCat = s.categorias.map((c, i) => `<c:pt idx="${i}"><c:v>${escapeXml(String(c))}</c:v></c:pt>`).join('');
    const ptsVal = s.valores.map((v, i) => `<c:pt idx="${i}"><c:v>${Number(v)}</c:v></c:pt>`).join('');
    return `<c:ser><c:idx val="${sIdx}"/><c:order val="${sIdx}"/>
      <c:tx><c:strRef><c:f/><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>${escapeXml(s.nombre)}</c:v></c:pt></c:strCache></c:strRef></c:tx>
      <c:spPr><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:ln><a:noFill/></a:ln></c:spPr>
      <c:invertIfNegative val="0"/>
      <c:cat><c:strRef><c:f/><c:strCache><c:ptCount val="${s.categorias.length}"/>${ptsCat}</c:strCache></c:strRef></c:cat>
      <c:val><c:numRef><c:f/><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${s.valores.length}"/>${ptsVal}</c:numCache></c:numRef></c:val>
    </c:ser>`;
  }).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"
  xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <c:chart><c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/>
    <a:p><a:pPr><a:defRPr b="1" sz="1400"/></a:pPr><a:r><a:rPr b="1"/><a:t>${escapeXml(titulo)}</a:t></a:r></a:p>
  </c:rich></c:tx><c:overlay val="0"/></c:title>
  <c:autoTitleDeleted val="0"/>
  <c:plotArea><c:layout/>
    <c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:varyColors val="0"/><c:gapWidth val="150"/>
      ${seriesXml}<c:axId val="10001"/><c:axId val="10002"/>
    </c:barChart>
    <c:catAx><c:axId val="10001"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/>
      <c:axPos val="b"/><c:numFmt formatCode="General" sourceLinked="0"/><c:tickLblPos val="nextTo"/>
      <c:spPr><a:ln><a:solidFill><a:srgbClr val="000000"/></a:solidFill></a:ln></c:spPr>
      <c:txPr><a:bodyPr rot="-2700000" vert="horz"/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="900" b="0"/></a:pPr></a:p></c:txPr>
      <c:crossAx val="10002"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/>
    </c:catAx>
    <c:valAx><c:axId val="10002"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/>
      <c:axPos val="l"/><c:numFmt formatCode="General" sourceLinked="0"/><c:tickLblPos val="nextTo"/>
      <c:crossAx val="10001"/><c:crosses val="autoZero"/><c:crossBetween val="between"/>
    </c:valAx>
  </c:plotArea>
  <c:legend><c:legendPos val="b"/><c:overlay val="0"/></c:legend>
  <c:plotVisOnly val="1"/><c:dispBlanksAs val="zero"/>
  </c:chart></c:chartSpace>`;
}

function generarChartPieXml(categorias, valores, titulo) {
  const ptsCat = categorias.map((c, i) => `<c:pt idx="${i}"><c:v>${escapeXml(String(c))}</c:v></c:pt>`).join('');
  const ptsVal = valores.map((v, i) => `<c:pt idx="${i}"><c:v>${Number(v)}</c:v></c:pt>`).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"
  xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <c:chart><c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/>
    <a:p><a:pPr><a:defRPr b="1" sz="1400"/></a:pPr><a:r><a:rPr b="1"/><a:t>${escapeXml(titulo)}</a:t></a:r></a:p>
  </c:rich></c:tx><c:overlay val="0"/></c:title>
  <c:autoTitleDeleted val="0"/>
  <c:plotArea><c:layout/>
    <c:pieChart><c:varyColors val="1"/>
      <c:ser><c:idx val="0"/><c:order val="0"/>
        <c:dLbls><c:numFmt formatCode="0%" sourceLinked="0"/><c:spPr><a:noFill/></c:spPr>
          <c:showLegendKey val="0"/><c:showVal val="0"/><c:showCatName val="1"/>
          <c:showSerName val="0"/><c:showPercent val="1"/><c:showBubbleSize val="0"/><c:separator> - </c:separator>
        </c:dLbls>
        <c:cat><c:strRef><c:f/><c:strCache><c:ptCount val="${categorias.length}"/>${ptsCat}</c:strCache></c:strRef></c:cat>
        <c:val><c:numRef><c:f/><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${valores.length}"/>${ptsVal}</c:numCache></c:numRef></c:val>
      </c:ser>
    </c:pieChart>
  </c:plotArea>
  <c:legend><c:legendPos val="r"/><c:overlay val="0"/></c:legend>
  <c:plotVisOnly val="1"/><c:dispBlanksAs val="zero"/>
  </c:chart></c:chartSpace>`;
}

async function inyectarGraficasEnXlsx(workbookBuffer, graficas) {
  const zip = await JSZip.loadAsync(workbookBuffer);
  let wbXml = await zip.file('xl/workbook.xml').async('string');
  let wbRels = await zip.file('xl/_rels/workbook.xml.rels').async('string');
  let contentTypes = await zip.file('[Content_Types].xml').async('string');
  const sheetMatches = wbXml.match(/<sheet /g) || [];
  let sheetCount = sheetMatches.length;
  let maxRId = (wbRels.match(/Id="rId(\d+)"/g) || []).reduce((max, m) => { const n = parseInt(m.match(/\d+/)[0]); return n > max ? n : max; }, 0);
  graficas.forEach((grafica, idx) => {
    sheetCount++; maxRId++;
    const chartId = idx + 1, drawingId = idx + 1, sheetId = sheetCount, rId = `rId${maxRId}`;
    const nombre = grafica.nombre || `Grafica${chartId}`;
    const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetData/><drawing r:id="rId1"/></worksheet>`;
    const drawingXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><xdr:absoluteAnchor><xdr:pos x="228600" y="228600"/><xdr:ext cx="9144000" cy="6858000"/><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${chartId+2}" name="Chart ${chartId}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="228600" y="228600"/><a:ext cx="9144000" cy="6858000"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rId1"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:absoluteAnchor></xdr:wsDr>`;
    const drawingRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart${chartId}.xml"/></Relationships>`;
    const sheetRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing${drawingId}.xml"/></Relationships>`;
    zip.file(`xl/charts/chart${chartId}.xml`, grafica.chartXml);
    zip.file(`xl/drawings/drawing${drawingId}.xml`, drawingXml);
    zip.file(`xl/drawings/_rels/drawing${drawingId}.xml.rels`, drawingRelsXml);
    zip.file(`xl/worksheets/sheet${sheetId}.xml`, sheetXml);
    zip.file(`xl/worksheets/_rels/sheet${sheetId}.xml.rels`, sheetRelsXml);
    wbXml = wbXml.replace('</sheets>', `<sheet name="${nombre}" sheetId="${sheetId}" r:id="${rId}"/></sheets>`);
    wbRels = wbRels.replace('</Relationships>', `<Relationship Id="${rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${sheetId}.xml"/></Relationships>`);
    contentTypes = contentTypes.replace('</Types>',
      `<Override PartName="/xl/worksheets/sheet${sheetId}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
      `<Override PartName="/xl/charts/chart${chartId}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>` +
      `<Override PartName="/xl/drawings/drawing${drawingId}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/></Types>`);
  });
  zip.file('xl/workbook.xml', wbXml); zip.file('xl/_rels/workbook.xml.rels', wbRels); zip.file('[Content_Types].xml', contentTypes);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

module.exports = { generarChartBarrasXml, generarChartPieXml, inyectarGraficasEnXlsx };
