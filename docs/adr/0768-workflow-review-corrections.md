# ADR 0768 — Akış inceleme adımında doğrulanmış yanıt düzeltmesi

Durum: Kabul edildi

## Bağlam

İnceleme adımı, yanıtı dolduran kişiye yayın kapsamındaki alanlar için düzeltme görevi verir. Yanıt düzeltme servisi doğrulanmış alıcı, kapsamlı belirteç, bildirim ve denetim kaydı sağlar.

## Karar

- Her iş akışı inceleme görevi özgün doğrulanmış alıcıyla ve en çok bir düzeltme isteğiyle eşleşir. Göreve doğrulanmış alıcının özeti bağlanır. Belirteç özet olarak saklanır ve mevcut form bildirim kanalıyla gönderilir.
- İstenen anahtarlar ve not, özgün yayın ve katılımcı diliyle doğrulanır. Geçersiz kapsam veya doğrulanmış adres eksikliği çalıştırmayı ürün hata koduyla durdurur.
- Başarılı düzenlemede run kilidi yanıt kilidinden önce alınır. Düzeltme, görev kararı ve yürütme girdisi aynı işlemde yazılır.
- Geçerlilik yedi günden erken olan görev son tarihinde veya görev kapanınca biter. Takip bağlantısı mevcut okuma yetkisini taşır.

## Sonuçlar

Yayımlanmış akış, düzeltmeden sonra `resubmitted` yolunu izler. İşlem, mevcut düzenleme ve e-posta yetkilerine dayanır.
