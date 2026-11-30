# 0105 — Platform işletim ekranları

Durum: Kabul edildi

## Bağlam

Yönetici eklenti değişikliği ve başarısız olay teslimi hakkında bir işlem başlatmadan önce ilgili kaydı incelemelidir. Hazır olmayan sunucu sağlık ayrıntılarını HTTP 503 ile döndürür.

## Karar

Eklenti onayı incelenen aday özetiyle, teslim yeniden denemesi seçilen teslim kimliğiyle gönderilir. Kuyruk ve teslim görünümleri ayrı cursor'lar kullanır. SDK yapılandırılmış sağlık yanıtını hem 200 hem 503 için doğrular. Yönetim ekranları sabit hata kodları ve izin verilen üstveriyi gösterir.

## Sonuçlar

Yönetici onayın yürürlüğe girmesi için yeniden başlatma gerektiğini ve teslim yeniden denemesinin planlandığını görür. Aday ve teslim durumu değişirse mevcut sunucu kontrolleri geçerlidir.
