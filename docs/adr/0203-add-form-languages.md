# 0203 — Tasarımdan form dillerini aç

Durum: Kabul edildi

## Bağlam

Önizleme şemada yapılandırılmış dilleri gösteriyor. Yeni form sahibi düzenleyiciden kullanılabilir dil ekleyebilmelidir.

## Karar

- Form dilleri dialogu varsayılan ve ek dilleri gösterir. Yaygın diller seçilebilir. Başka dil için şemanın BCP 47 doğrulaması kullanılır.
- Ekleme güncel dil listesini genişleten `form.locale.add` işlemidir. Büyük/küçük harf bakımından eşleşen katkı boş geçer. Eşzamanlı farklı eklemeler sunucu sırasında birleşir.
- Geri alma önceki dil listesini geri yükler ve kayıtlı metinleri korur. Editörün arayüz dili ve formun varsayılan dili bağımsızdır.

## Sonuçlar

Eklenen diller önizleme seçicisinde kullanılır. Çeviri içeriği ayrı arayüzde düzenlenir.
