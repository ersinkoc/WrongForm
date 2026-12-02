# ADR 0261 — Değişmez sürümden atomik taslak geri yükleme

Durum: Kabul edildi

## Bağlam

Yayımlanmış bir sürüm, geçici anahtar çakışmaları ve ara sayfa durumları oluşturabilecek çok sayıda tasarım farkı içerebilir.

## Karar

Sunucu seçilen sürümü aynı tenant ve form kapsamında okur. Taslak revizyonunu satır kilidi altında denetler. Fark, değişen veya kaldırılan node'ları, gerektiğinde sayfa sırasını ve form ayarlarını taşıyan tek `form.restore` op'ına dönüştürülür. Uygulama yalnız nihai şemayı yapısal olarak denetler. Ters op eski taslağı yeniden kurar.

İstemci genel op yolundan geri yükleme op'ı gönderemez. Yetkili restore yolu sürüm kimliğini ve beklenen revizyonu alır. Eşzamanlı op ile geri yükleme yeniden tabanlanmaz. Geri yükleme önceki yerel geri alma adımlarının üzerine yazmasını engeller. Tekrarlanan aynı istek anahtarı mevcut sonucu döndürür.

## Sonuçlar

Güncel yayın işaretçisi ve sürüm satırları korunur. Taslak olayları normal realtime geçmişinden iletilir. Geri yükleme yayımlama adımını ayrıca bırakır.
