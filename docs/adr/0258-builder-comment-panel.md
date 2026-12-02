# ADR 0258 — Düzenleyicide yorum paneli ve açık dizi rozetleri

Durum: Kabul edildi

## Bağlam

Yorumlar form düzenlemelerini kesintiye uğratmadan alan veya sayfanın yanında okunur.

## Karar

Düzenleyici izinli forma ait açık kök yorum sayılarını ayrı bir küçük yanıtla alır. Alan çerçevesi yalnız mevcut alanın sayısını gösterir. Panelin yazma alanı açıldığı bağlamı gösterir. Kökler ve yanıtlar normal API'den sayfalanır. Yorum gövdesi düz metin olarak çizilir.

Çözüm, yanıt ve yeni yorum bildirimi açık paneli ve sayaçları yeniler. Silinmiş bağlam metinle belirtilir. Gezinilebilen bağlam seçilirken panel kapanır ve odak ilgili alan veya sayfaya döner. Normal kapanış açan öğeye odak verir.

## Sonuçlar

Yorum okuma taslak düzenleme yetkisine bağlı değildir. Yazma denetimleri mevcut `forms:comment` iznini izler.
