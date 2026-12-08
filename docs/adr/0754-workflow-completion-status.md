# ADR 0754 — Akış sonucunda yanıt durumunu güncelle

Durum: Kabul edildi

## Bağlam

Bir akışın sonucu, form yanıtının kaydedilmiş durumuna yansıyabilir.

## Karar

Tasarımcı her bitiş sonucu için isteğe bağlı bir durum seçer. Yayın sırasında hedefin formda tanımlı olduğu doğrulanır. Çalıştırma bittiğinde kaynak yanıtın güncel form durumlarıyla tekrar denetlenen değişiklik, çalışma ve denetim olaylarıyla aynı işlemde uygulanır. Yayından sonra kaldırılan durum yerine değer yazılmaz ve atlama olayı kaydedilir.

## Sonuçlar

Yayımlanmış akış ayarları korunur. Durum değişmesinden başlayan bağlı akışlar mevcut nedensellik sınırına tabidir.
