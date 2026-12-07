# Form digitization evaluation

Mode: local reference model `ollama:qwen3-vl:4b-instruct`. Model digest `84f7ed8042fa7cdbd902f7dcb7d0370e032095047cc3244179f263b77b5bc318`.

Field F1: 92.5% (target 85%). Type accuracy among matched fields: 87.2% (target 80%).
Matched fields with a source box: 117/117.
The reference model met the field detection and type accuracy thresholds.

Twenty completed model responses were recovered after interruptions. The final five cases ran against the same model digest and prompt. One PDF hit the 240-second request limit and contributes five missed fields to these metrics.

| Form | Source | Expected | Found | Matched | Correct type | Source boxes | Result |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| course-registration | pdf | 6 | 6 | 6 | 6 | 6 | Read |
| new-supplier | scan | 5 | 5 | 5 | 3 | 5 | Read |
| equipment-request | pdf | 5 | 5 | 5 | 5 | 5 | Read |
| housing-inquiry | scan | 5 | 6 | 5 | 3 | 5 | Read |
| visitor-badge | pdf | 5 | 5 | 5 | 5 | 5 | Read |
| incident-report | scan | 5 | 5 | 5 | 5 | 5 | Read |
| expense-claim | pdf | 5 | 5 | 5 | 4 | 5 | Read |
| delivery-instructions | scan | 5 | 5 | 5 | 3 | 5 | Read |
| volunteer-signup | pdf | 5 | 7 | 4 | 3 | 4 | Read |
| maintenance-log | scan | 5 | 6 | 4 | 4 | 4 | Read |
| library-account | pdf | 5 | 5 | 5 | 4 | 5 | Read |
| small-grant | scan | 5 | 5 | 5 | 4 | 5 | Read |
| appointment | pdf | 5 | 5 | 5 | 5 | 5 | Read |
| clinic-intake | scan | 5 | 5 | 5 | 5 | 5 | Read |
| workshop-feedback | pdf | 5 | 5 | 5 | 5 | 5 | Read |
| etkinlik-kaydi | scan | 5 | 5 | 5 | 5 | 5 | Read |
| masraf-talebi | pdf | 5 | 5 | 5 | 4 | 5 | Read |
| servis-talebi | scan | 5 | 5 | 4 | 4 | 4 | Read |
| ise-baslama | pdf | 5 | 5 | 5 | 3 | 5 | Read |
| depo-envanter | scan | 5 | 6 | 4 | 4 | 4 | Read |
| ziyaretci | pdf | 5 | 5 | 5 | 5 | 5 | Read |
| tesis-kiralama | scan | 5 | 5 | 5 | 4 | 5 | Read |
| aile-iletisim | pdf | 5 | 6 | 5 | 4 | 5 | Read |
| gorev-degisikligi | scan | 5 | 5 | 5 | 5 | 5 | Read |
| egitim-degerlendirme | pdf | 5 | 0 | 0 | 0 | 0 | ai.provider_failed |
