# ADR 0269 — Bağlı blok sürümünü taslağa taşıma

- Durum: Kabul edildi
- Tarih: 2026-12-02

## Bağlam

Yeni blok sürümü, formdaki örneğin yerel kimlikleri, veri anahtarları ve çevresindeki form düzeni ile birlikte uygulanır.

## Karar

Plan yalnız aynı bağlı örneğin node'larıyla çalışır. Kardeş köklerin sıralarını ve çevredeki alanları korur. Sürümde kalan kaynak kimlikleri için formdaki kimlik ve anahtar kullanılır. Yeni kök ve alt ağaca yeni kimlik ayrılır. Pano kapsam eşlemesi, sürümün WFX başvurularını hedef anahtarlara taşır.

Plan güncel formun kopyasına uygulanır. İlgisiz alt ağaç, birden fazla hedef ebeveyn veya yeni ifade hatası varsa onay durur. Uygulama onaylanan revizyonda tek işlem grubudur.

## Sonuçlar

Güncelleme veri anahtarı veya düzenleyici kimliğini kaybetmeden ileri sürüme geçer. Ayrılmış örnekler ve yayımlanmış form sürümleri tutulur. Başka düzenleyici araya girerse yeni revizyonla tekrar onay gerekir.
