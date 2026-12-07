# ADR 0598 — Builder konuşmalarına dönme

Durum: Kabul edildi

## Bağlam

Bir form için tek görüşmeyi göstermek, yeni konu açmayı ve mesaj sınırına ulaşmış bir konuşmadan ayrılmayı zorlaştırıyor.

## Karar

Kullanıcı aynı formda yeni boş konuşma açabilir ve önceki konuşmaları listeleyebilir. Var olan konuşmalar ve mesajlar saklanır. Okuma ve yazma, kuruluş ve formun yanında kullanıcı kimliğini de sorgular.

Yeni boş konuşma kısa bir kapsam kilidiyle açılır ve en güncel görüşme boşsa o görüşme kullanılır. Seçili konuşmanın yeni turu kendi ETag'i ile kaydedilir. Varsayılan görünüm güncellenen son konuşmayı gösterir.

## Sonuçlar

Editör 200 mesaja ulaşan konuşmadan yeni bir görüşmeye geçebilir. Kullanıcının eski görüşmeleri açılıp sürdürülebilir.
