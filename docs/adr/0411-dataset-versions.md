# ADR 0411 — Sürümlü kuruluş dataset'leri

Durum: Kabul edildi

## Bağlam

Form seçenekleri kuruluş verilerinden okunabilir. Yükleme tamamlanmadan veya eşzamanlı düzenlemeler sürerken form tutarsız satır görmemelidir.

## Karar

Dataset tenant'a ait, sabit bir anahtar ve türü tanımlı kolonlar taşır. Satır anahtarı bir kolon olarak seçilir. Metadata revizyonla güncellenir, arşiv geri alınabilir. İlk yüklemeden sonra kolon tanımı ve satır anahtarı sabittir.

CSV ve JSON doğrulanan veri sürümüne yazılır. Yerine koyma yeni satırları kullanır. Upsert önceki sürümün girişte bulunmayan satırlarını da yeni sürüme alır. Yüklemeyle etkin sürüm işaretçisi aynı veritabanı işleminde değişir. Önceki sürümler korunur.

Yayımlanmış form, tenant alanındaki dataset anahtarıyla etkin sürümü okur. Kaynak ve kolonlar yayın şemasından belirlenir. İstemci yalnız arama ve alan yolunu iletir.

## Sonuçlar

Yeniden denemeler idempotency ve revizyonla sınırlanır. Olaylar kolon başlıkları ile satır değerlerini taşımaz. Arşivlenmiş bir dataset, yönetim kaydını ve önceki sürümleri korur.
