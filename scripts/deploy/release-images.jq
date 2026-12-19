select(.sha==$sha and .schema==1) | .images as $images |
{api:"api", "media-worker":"api", "media-bucket":"api", migrate:"api-migrate",
 "pdf-render-worker":"pdf-render-worker", admin:"admin", storefront:"storefront", web:"web"} |
map_values(. as $name | $images[$name] as $hash |
  if ($hash|test("^sha256:[a-f0-9]{64}$")) then
    {image: ("ghcr.io/hordekiller/iranyaragh/" + $name + "@" + $hash)}
  else error("Invalid image digest") end) | {services: .}
