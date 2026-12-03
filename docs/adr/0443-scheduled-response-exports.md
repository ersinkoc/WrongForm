# ADR 0443 — Zamanlanmış yanıt çıktıları

Durum: Kabul edildi

## Bağlam

Form sahibi, kaydettiği sorgunun belirli zamanlarda çalışmasını ve çıktının yetkili ekip üyelerinin geçmişine gelmesini ister. Bir kuruluşun zamanlaması başka kuruluşun işiyle birleşmemelidir.

## Karar

Program, form, ad, beş alanlı cron, IANA zaman dilimi, biçim, sorgu ve en çok yirmi etkin kullanıcı kimliği tutar. Kayıt olayına güncel `submissions:read` ile `submissions:export` izinleri sahip istek oturumu yetki verir. Programı sahibi düzenler ve durdurur. Bir sonraki zaman, pg-boss'un mevcut cron önizleme işlevinden hesaplanır. [pg-boss zamanlama sözleşmesi](https://pgboss.io/api/scheduling#previewschedule-cron-options)

Dakikalık çekirdek iş, süresi gelen programı tenant kapsamında kilitler. Program sahibinin ve alıcıların iki izni tekrar okunur. O anki yayın ve yanıt üst sınırı sabitlenir. Uygun her alıcı için kendi kimliğine bağlı bir çıktı işi ve olay oluşturulur. Programın ilerlemesi ve herkese açık olmayan `export.schedule_fired` denetim olayı aynı işlemde kaydedilir. Eşleşen alıcı yoksa iş sayısı sıfır olur.

Kesintiden dönüşte o anda süresi geçmiş program bir kez çalışır ve sonraki zaman güncel saatten hesaplanır. Kayıt son çalışma zamanını, kuyruğa alınan iş sayısını ve gerekiyorsa atlama nedenini gösterir. Durdurulan program satırı korunur.

## Sonuçlar

Alıcı kendi işi ve güncel yetkisiyle indirme yapar. Yeniden teslim, aynı program çalışmasından ikinci bir iş kümesi çıkarmaz.
