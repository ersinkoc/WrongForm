# ADR 0720 — İçerik revizyonu ve otomatik sınıflandırma etiketi

Durum: Kabul edildi

## Bağlam

Bir sınıflandırma etiketi aynı yanıtın ETag’ini ilerletir. Yanıtın kendisi değişmediğinde bekleyen özet veya belge analizi ve kayıtlı önerileri kullanılabilir kalmalıdır.

## Karar

Otomatik analiz, değerler ve bağlı yayın için ek içerik revizyonu kullanır. Durum, atama ve etiket değişiklikleri genel revizyonu ilerletmeye devam eder. Elle başlatılan önizleme ve düzenleme mevcut ETag denetimiyle çalışır. Kayıtlı sonuç okuması güncel genel ETag ve aynı içerik revizyonunu ister.

## Sonuçlar

Yayımlanmış sınıflandırma planı etiket eklemeyi açmışsa geçerli etiket, analiz kaydı ve standart zaman çizelgesi olayıyla birlikte aynı işlemde yazılır. Önceki iş yükleri özgün genel revizyonuyla çalışır. Eski sonuçların içerik revizyonu yalnız genel revizyon hâlâ eşleşiyorsa belirlenir.
