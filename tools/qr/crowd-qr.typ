#import "@preview/tiaoma:0.3.0"

#let url = sys.inputs.at("url", default: "https://example.com/play")
#let mode = sys.inputs.at("mode", default: "poster")

#let qr(size) = tiaoma.qrcode(
  url,
  options: ("option-1": 4, "whitespace-width": 4),
  width: size,
)

#if mode == "poster" {
  set page(paper: "a4", margin: 0pt)
  block(width: 100%, height: 100%, fill: white)[
    #align(center + horizon)[
      #qr(180mm)
    ]
  ]
} else {
  set page(paper: "a4", margin: 10mm)
  let card() = rect(
    width: 100%,
    height: 100%,
    stroke: (paint: rgb("#9aa4ad"), thickness: 0.5pt, dash: "dashed"),
    radius: 3mm,
    inset: 6mm,
  )[
    #align(center + horizon)[
      #qr(62mm)
    ]
  ]
  block(width: 100%, height: 100%)[
    #grid(
      columns: (1fr, 1fr),
      rows: (1fr, 1fr),
      gutter: 6mm,
      card(), card(), card(), card(),
    )
  ]
}
