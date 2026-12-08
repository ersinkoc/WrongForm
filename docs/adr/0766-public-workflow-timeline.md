# ADR 0766 — Takipte kamuya açık adımlar

Durum: Kabul edildi

## Bağlam

Yanıt sahibi takip bağlantısıyla güncel durumu görüyor. Akış tasarımcısı kimi adımları da paylaşmak isteyebilir.

## Karar

Takip edilen çalıştırmanın değişmez yayınında `public: true` olan adımlar seçilir. `none` adım göstermez, `public` tamamlanan adımları, `all` etkin adımları da gösterir. Her adım yalnız etiket, zaman ve işlenme durumu verir. Onaycı bilgileri, adım girdileri, sonuç yükü ve hata ayrıntıları yayınlanmaz.

## Sonuçlar

Tasarımcı yeni yayında görünürlüğü açıkça belirler. Eski çalıştırmaların gösterimi kendi yayın ayarlarını korur.
