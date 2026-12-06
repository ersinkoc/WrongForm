# ADR 0506 — Taslaktan raster baskı önizlemesi

Durum: Kabul edildi

## Bağlam

Baskı sekmesi kaydedilmiş taslağın gerçek sayfa kırılımlarını ve kâğıt boyutlarını gösterebilmelidir.

## Karar

Oturumlu önizleme ucu geçerli çalışma alanı okuma yetkisini ve taslak revizyonunu denetler. Örnek değerler yanıt motorunun görünürlük ve alan kurallarından geçer. Otomatik baskı aynı etkin sağlayıcıyla geçici PDF'ye, ardından 96 DPI PNG sayfalarına dönüştürülür.

Örnek model, sabit bir yanıt numarası ve isteğin sunucu saatini kullanır. QR etkinse önizleme kodu ayrılmış örnek alan adını kullanır. İstek bir belge olayı veya kalıcı kayıt üretmez. Bağlantı kesilirse oluşturucu işi iptal edilir.

## Sonuçlar

Editör her PNG'yi fiziksel sayfa boyutlarıyla gösterebilir. Kurulumda raster sağlayıcı yoksa kâğıt kılavuzu çalışır.
