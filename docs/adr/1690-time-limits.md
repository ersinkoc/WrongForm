# ADR 1690: Süre sınırı ve süre takibi

Durum: Kabul edildi

## Bağlam

Sınav ve süreli anketler süre sınırı, kalan süre gösterimi ve süre dolunca belirli bir davranış ister (issue #12). Tarayıcı saati değiştirilebildiği için kararı sunucu vermelidir. Motorun boyut sınırı doludur.

## Karar

- `settings.timing` formun, `page.timeLimitSeconds` sihirbaz sayfasının sınırıdır. Soru sınırı için tek soruluk sayfa kullanılır.
- Form süresi oturumun `now_anchor` anından sayılır. Devam bağlantısı aynı oturumu açtığı için süre durmaz ve yenilenmez.
- Tarayıcı her sayfa değişiminde `POST /sessions/{id}/clock` çağırır. Sunucu sayfada geçen süreyi `page_clock` sütununda toplar ve kalan süreyi döndürür. Tarayıcı yalnız gösterir.
- Form süresi dolunca `submit` yanıtları gönderir, `flag` kabul edip işaretler, `block` reddeder (`409 conflict.time_limit`). Sayfa süresi dolunca sonraki sayfaya geçilir.
- Zorunlu alan kuralı değişmez. Eksik zorunlu yanıt tamamlanabilir, yanıt `meta.timeLimit = 'exceeded'` olarak işaretlenir.
- Ağ gecikmesi için 10 saniye pay vardır. `block` ödeme alanıyla birlikte yayımlanamaz, çünkü ödeme alınmış olabilir.
- `trackQuestions` açıksa tarayıcının ölçtüğü soru süreleri `meta.questionMs` içinde saklanır. Hassas ve analitikten çıkarılmış sorular ile izlenmek istemeyen tarayıcılar hariçtir.

## Sonuçlar

- Oturum tablosuna `page_clock` eklenir. Motor değişmez.
- Soru süreleri tarayıcının ölçümüdür, sınır kararında kullanılmaz.
- Form tanımı baştan tarayıcıya iner. Teknik bir katılımcı sonraki sayfanın sorularını süre başlamadan okuyabilir ve bittikten sonra eski sayfanın yanıtını değiştirebilir. Kesin sınır form süresidir.
