# ADR 0656 — Yanıt toplamı planındaki biçim hatasını bir kez düzelt

Durum: Kabul edildi

## Bağlam

Model tamamlanan yanıtta doğru toplama niyetini kullansa da planı JSON sözleşmesine uymayan bir biçimde verebilir.

## Karar

Tamamlanmış yanıtın JSON veya plan şeması geçersizse aynı soru için bir kez daha dene. Güncel kuruluş iznini, çalışma alanını ve yayımlanmış sürümü tekrar doğrula. Düzeltme istemine yalnız sabit şema açıklaması ve yetkili alan kataloğuyla verilen soru aktarılır. Sağlayıcı hatası, model araç çağrısı, SQL planı güvenlik reddi ve açıklama hatası yeniden denenmez.

## Sonuçlar

Geçersiz model yanıtı SQL çalıştırmaz. Önceki hatalı model metni ve ham yanıt verileri düzeltme isteğine girmez.
