# ADR 0332 — Seçenek listesini alanın güncel isteğiyle eşleştir

Durum: Kabul edildi

## Bağlam

Seçenek kaynağı, başka alanların değerleriyle değişebilir. Kaynak yanıtları farklı sırada gelebilir ve geçerli bir seçim yükleme sürerken korunmalıdır.

## Karar

Runtime açık ve etkin alan için motorun eklenti seçenek isteğini izler. Değişen istek kısa beklemeden sonra yayın alanının yoluyla gönderilir. Önceki çağrı iptal edilir. Kapanan alanın beklemesi ve ağ isteği sonlanır.

Sonuç motorun `setOptions` sözleşmesiyle güncel isteğe girer. Geçerli seçimler korunur. Yalnız yeni liste seçim değerini içermediğinde alanın yanındaki durum mesajı temizliği duyurur. Kaynak ulaşılamıyorsa aynı parametrelerle tekrar denenebilir.

## Sonuçlar

Geciken kaynak sonucu mevcut listeyi ve yanıtı geçersiz kılamaz. Dataset satırı araması P3-T16 sözleşmesine bağlıdır.
