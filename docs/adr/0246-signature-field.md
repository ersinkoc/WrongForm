# ADR 0246 — İmza alanında yerel çizim ve yazı

Durum: Kabul edildi

## Bağlam

Form tasarımcıları katılımcının imza görünümü bırakabileceği bir alan ekler. Tasarım ve önizleme boş, düzenlenen ve kaydedilen durumları göstermelidir.

## Karar

İmza alanı hassas veri olarak başlar. Renk altı basamaklı hex ile doğrulanır. Çizim yüzeyi Pointer Events ve klavye imlecini aynı çizgi modeline bağlar. Son çizgi geri alınabilir, çalışma yüzeyi temizlenebilir. İzin verilirse Radix sekmesinde ad yazılarak imza görünümü oluşturulur.

Etkin düzenleme açıkça kaydedilince PNG üretilir ve mevcut yükleme cephesine verilir. Önizleme bu PNG'yi yalnız oturum içinde saklar. Değişikliği iptal etmek kayıtlı cevabı korur. Kayıtlı imza ayrıca kaldırılabilir.

## Sonuçlar

İmza görseli standart `FileRef` sınırını kullanır. Yanıtın yerel görsel önizlemesi sayfalar arası gezinmede korunur. Faz 8 belgenin elektronik imza hizmetini tanımlar.

- [W3C Pointer Events](https://www.w3.org/TR/pointerevents/)
- [W3C Keyboard Accessibility](https://www.w3.org/WAI/WCAG21/Understanding/keyboard.html)
