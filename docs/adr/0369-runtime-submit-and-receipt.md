# ADR 0369 — Doldurma akışında gönderim ve onay

Durum: Kabul edildi

## Bağlam

Dolduran tek sayfayı veya sihirbaz özetini bitirdiğinde aynı ekranda gönderimi, alan düzeltmesini ve onayı tamamlar.

## Karar

Gönderim, tek sayfa sonunda ve sihirbazın son adımında veya özetinde gösterilir. Etkin honeypot klavye ve yardımcı teknoloji akışının dışında kalır. İstek beklerken ikinci gönderim engellenir. Aynı cevapla bağlantı hatası sonrası aynı anahtar ve gövde yeniden kullanılır. Cevap değişirse yeni anahtar oluşturulur.

Alan hatası renderer üzerinden kontrole bağlanır. Sihirbaz gerekirse düzeltme için ilgili adımı açar. Odak ilk hatalı kontrole, başarılı yanıtta onay başlığına taşınır. Metin onayı düz yazıyla gösterilir, yönlendirme SDK tarafından doğrulanmış adrese gider. Onay kartında tema renkleri, durum işareti ve okunur yanıt numarası yer alır. Tek sayfalı formun mobil gönderim düğmesi kullanılabilir alanı doldurur.

## Sonuçlar

Mobil ve klavye kullanıcıları aynı akışı tamamlar. Bağlantı kesilirse mevcut cevap ve aynı gönderim denemesi korunur.
