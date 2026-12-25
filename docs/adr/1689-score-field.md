# ADR 1689: Kurala dayalı puanlama

Durum: Kabul edildi

## Bağlam

Sınav ve değerlendirme formları seçenek başına puan, toplam puan, puan aralığı ve geri bildirim ister (issue #11). Öneri, şemaya `assessments` bölümü ve motora toplama hücresi eklemekti. Motorun boyut sınırı doludur ve çekirdek alan tiplerini bilmez.

## Karar

- Puanlama yeni bir alan tipidir: `core-fields/score`. Değeri sayıdır, kurallar onu `total > 20` gibi okur. Bir formda birden çok puan olabilir.
- `questions[].source` bildirilmiş bir ifadedir. Motor onu hesaplar, alan `resolveValue` ile puanları toplar. Aynı kod istemcide ve sunucuda çalışır. Soru anahtarı değişince kaynak da değişir, silinen soru yayını durdurur.
- `logic.value` hep `0` ifadesidir. İstemcinin gönderdiği puan böylece atılır.
- Çakışan aralık yayını durdurur, aralıklar arasındaki boşluk ve eksik çeviri uyarır.
- `display` puanı doldururken (`form`), yalnız gönderimden sonra (`receipt`) veya hiç (`hidden`) gösterir.
- SDK'ya `receipt(value, props, context)` eklenir. Sunucu sonucu onay mesajının `results` listesine yazar. Çekirdek puanı bilmez.
- Formda gizli olan alanlar katılımcıya giden alındı e-postasındaki yanıtlardan da çıkarılır. Yanıt inceleme ekranı ise onları gösterir (`revealHidden`).

## Sonuçlar

- Motor, veri modeli ve migration değişmez.
- Puan kuralları yayımlanan şemadadır. Meraklı bir katılımcı tarayıcıda okuyabilir, `hidden` bir gizlilik sınırı değildir.
- Tekrarlı gruplardaki sorular ve metin, sayı ve çift ölçekli matrisler puanlanmaz.
- Yönlendirme yapan onay sonuç göstermez.
