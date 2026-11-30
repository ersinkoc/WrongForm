# 0079 — Eklenti HTTP rotaları

Durum: Kabul edildi

## Bağlam

SDK `ctx.http.route` sunar. Eklenti rotalarının yaşam döngüsü, yol eşleşmesi ve istek yetkisi HTTP kabuğunda uygulanır.

## Karar

Kurulumda onaylanan eklenti rotaları setup sırasında `/api/v1/plugins/<pluginId>` öneki için kaydedilir. Yol `/{name}` parametreleri taşıyabilir. Aynı HTTP yöntemi ve yol şekli tek bir kayda izin verir. Eşleşmede soldan sağa sabit bileşen önceliklidir.

`admin` oturum, `apiKey` API anahtarı ister. Her ikisi etkin tenant bağlamı gerektirir. `public` anonim erişime açıktır. Doğrulanmış oturum veya API anahtarı ile tenant çözülürse eklenti o tenant'ta etkin olmalıdır. Bir `permission` atanmışsa doğrulanmış tenant izni aranır. Anonim erişimde tenant `null` kalır.

## Sonuçlar

Rotalar ortak CSRF ve yanıt politikasından geçer. Gövde şeması JSON girişinden ayrıştırılır. Eklenti durduğunda veya tekrar yüklendiğinde HTTP sunucusu güncel kayıtları kullanır. Her yanıt `Cache-Control: no-store` alır.
